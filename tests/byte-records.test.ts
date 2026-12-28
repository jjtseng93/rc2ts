import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {onTrace,type TraceEvent} from "../src/flow";
import {buildProbe} from "./native-audit";
import {RangeSpan} from "./byte-records-aot";
import {SourceFile as RustSource} from "../output/rustc_span/src/lib.partial";
import {make_coords} from "../output/rustc_codegen_llvm/src/coverageinfo/mapgen/spans";
import {SourceFile,SourceMap,LocalFileId} from "../output/rustc_codegen_llvm/src/coverageinfo/mapgen/spans.imports";

const read=(file:string)=>readFileSync(file,"utf8");
const root=resolve(import.meta.dir,".."),compiler=join(root,"compiler"),out=join(root,"output");
const coverage="rustc_codegen_llvm/src/coverageinfo",path=coverage+"/mapgen/spans",file=join(compiler,path+".rs");
test("byte coordinate records follow the imported FFI definition, closures, predicates and cfg",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-coords-"));
  try{
    const rs=read(file),targets=sourceOptions(["--compiler-targets"]).targets;
    const dep=join(dir,"tracing-0.1.0");
    await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="tracing"\nversion="0.1.0"\nedition="2021"\n');
    await Bun.write(join(dep,"src/lib.rs"),"mod macros;");
    await Bun.write(join(dep,"src/macros.rs"),`
#[macro_export] macro_rules! debug {
  (?$k:ident, $($t:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::DEBUG, { ?$k, $($t)* }) };
}`);
    for(const [arch,debug] of [["arm64",true],["x64",true],["arm64",false]] as const){
      const cfg=hostCfg(arch,"linux");
      if(!debug)cfg.delete("debug_assertions");
      const dest=join(dir,arch+String(debug));
      const m=moduleIndex(compiler,dest,cfg,undefined,"../rust/library",[dep],undefined,undefined,undefined,targets);
      const target=m.target(file),ffi=join(compiler,coverage+"/ffi.rs");
      const run=(code:string,provider=read(join(out,coverage+"/ffi.ts")))=>translate(code,target,
        m.resolver(file,target,p=>p===ffi?provider:undefined,true));
      const ts=run(rs);
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.60);
      for(const comment of rs.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(comment);
      expect(ts).toContain("if (debug_assertions) debug_assert(false");
      expect(ts).toContain('import type * as ffi from "../ffi"');
      await m.writePaths(new Map([[file,ts]]));
      expect(read(join(dest,path+".imports.ts"))).toContain("const debug_assertions = "+debug);
      if(debug){
        expect(read(join(out,path+".ts"))).toEndWith(ts);
        expect(read(join(dest,path+".imports.ts"))).toBe(read(join(out,path+".imports.ts")));
      }
      if(!debug){
        await Bun.write(target,ts);
        await Bun.write(m.target(ffi),read(join(out,coverage+"/ffi.ts")));
        const entry=join(dest,"release.ts");
        await Bun.write(entry,`
import {make_coords} from "./${path}";
import {SourceFile,SourceMap} from "./${path}.imports";
import {SourceFile as Raw} from "${join(out,"rustc_span/src/lib.partial")}";
import {RangeSpan} from "${join(root,"tests/byte-records-aot")}";
const map=new SourceMap(),file=new SourceFile(Raw.new("empty.rs","a🦀"));
for (const span of [new RangeSpan(2,2),new RangeSpan(2,0),new RangeSpan(0,0x7fff_ffff)])
    if (make_coords(map,file,span)!==null) throw Error("invalid region survived");
console.log(make_coords(map,file,new RangeSpan(1,5))?.end_col);
`);
        const {probe,causes,log}=buildProbe(dir,entry);
        expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,"--tsconfig-override=output/tsconfig.json",entry],[probe]]){
          const run=Bun.spawnSync(cmd,{cwd:root});
          expect(run.exitCode,run.stderr.toString()).toBe(0);
          expect(run.stdout.toString().trim()).toBe("6");
        }
      }
      const renamed=run(rs.replaceAll("Coords","Region").replaceAll("line_and_byte_column","locate")
        .replaceAll("check_coords","valid").replaceAll("line_index","idx").replaceAll("all_nonzero","positive")
        .replace(" + 1, (rpos"," + 2, (rpos"));
      expect(renamed).toContain("idx + 2");
      expect(renamed).toContain("let $pair0 = locate(lo)");
      expect(renamed).toContain("return valid(new Region(");
      expect(renamed).toContain("if (positive &&");
      expect(()=>run(rs,"export class CoverageSpan {}")).toThrow();
      for(const [bad,alt] of [[".lookup_line(",".lookup_column("],[".into_iter().all(",".into_iter().any("],
        ["start_col) <= (","start_col) >= ("],["use tracing::debug","use other::debug"],
        ["line_index + 1","other + 1"],["file_id, start_line","file_id, address"],
        ["let line_start = file.lines()","let line_start = file.stored_lines()"]])
        expect(()=>run(rs.replace(bad,alt)),bad).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("1-based UTF-8 byte columns include combining marks, emoji, EOF, and normalized newlines",()=>{
  const map=new SourceMap();
  for(const source of ["\ufeffé🦀\r\n中🦋!","e\u0301👩‍💻 \n\n測試","abc","🦀\n🦀\n"]){
    const raw=RustSource.new("🦀.rs",source),text=raw.src;
    raw.start_pos=256;
    const file=new SourceFile(raw);
    const starts:number[]=[0];
    const bytes=Buffer.from(text);
    for(const [i,b] of bytes.entries())if(b===10&&i+1<bytes.length)starts.push(i+1);
    for(let i=0;i<bytes.length;i++){
      const j=i+1,lo=starts.findLastIndex(x=>x<=i),hi=starts.findLastIndex(x=>x<=j);
      const coords=make_coords(map,file,new RangeSpan(256+i,256+j));
      const rec=coords?.make_coverage_span(new LocalFileId(i));
      expect(rec).toEqual({file_id:i,start_line:lo+1,start_col:i-starts[lo]+1,end_line:hi+1,end_col:j-starts[hi]+1});
    }
  }
  const empty=new SourceFile(RustSource.new("empty.rs",""));
  expect(make_coords(map,empty,new RangeSpan(0,1))).toBeNull();
  for(const bad of [-1,0xffff_ff01,Infinity,1.25])expect(()=>new LocalFileId(bad)).toThrow();
  expect(new LocalFileId(0xffff_ff00).as_u32()).toBe(0xffff_ff00);
});

test("empty, reversed, zero and high-bit regions follow the debug assertions and trace",()=>{
  const raw=RustSource.new("x.rs","abc"),map=new SourceMap(),file=new SourceFile(raw);
  const events:TraceEvent[]=[],done=onTrace(e=>events.push(e));
  try{
    expect(()=>make_coords(map,file,new RangeSpan(1,1))).toThrow("empty span");
    expect(events).toHaveLength(0);
    for(const end of [1,0x7fff_ffff,0xffff_ffff])
      expect(()=>make_coords(map,file,new RangeSpan(2,end))).toThrow("Improper source region");
    expect(()=>make_coords(map,new SourceFile(raw,-1),new RangeSpan(0,1))).toThrow("Improper source region");
    expect(events).toHaveLength(4);
    expect(events[0].value).toMatchObject({is_ordered:false,all_nonzero:true});
    expect(events[1].value).toMatchObject({end_col_has_high_bit_unset:false});
    expect(events[2].value).toMatchObject({all_nonzero:false});
    expect(events[3].value).toMatchObject({all_nonzero:false});
    expect(make_coords(map,file,new RangeSpan(0,0x7fff_fffe))?.end_col).toBe(0x7fff_ffff);
  }finally{done();}
});

test("the real normalized file and both signs of doctest offsets run in one native caller",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-coords-"));
  try{
    const entry=join(import.meta.dir,"byte-records-aot.ts"),{probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,"--tsconfig-override=output/tsconfig.json",entry],[probe]]){
      const run=Bun.spawnSync(cmd,{cwd:root});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString().trim()).toBe("0,11,3,12,8,1,1,4");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {Idx,IntoSliceIdx} from "../output/rustc_index/src/idx";
import {core,ops,usize,u32} from "../src/host-ranges";
import {auditProbe,buildProbe} from "./native-audit";

const root=join(import.meta.dir,".."),compiler=join(root,"compiler"),id="rustc_index/src/idx";
const file=join(compiler,id+".rs"),target=join(root,"output",id+".ts");
const source=readFileSync(file,"utf8"),code=readFileSync(target,"utf8");
test("typed indices check both widths and preserve range endpoints",()=>{
  const max=Idx.usize(usize.MAX),last=Idx.u32(u32.MAX),start=Idx.u32(1n);
  const slot={value:last};
  expect(max.index()).toBe(usize.MAX);
  expect(max.new(4n).index()).toBe(4n);
  expect(()=>Idx.usize(usize.MAX+1n)).toThrow();
  expect(()=>Idx.u32(-1n)).toThrow();
  expect(()=>Idx.u32(u32.MAX+1n)).toThrow();
  expect(()=>last.new(u32.MAX+1n)).toThrow();
  expect(()=>max.plus(1n)).toThrow();
  expect(()=>last.increment_by(slot,1n)).toThrow();
  expect(slot.value).toBe(last);
  const convert=IntoSliceIdx.RangeInclusive<typeof start,string>();
  const span=convert(ops.RangeInclusive.new(last,start));
  expect([span.start(),span.end()]).toEqual([u32.MAX,1n]);
  const next=IntoSliceIdx.CoreRangeInclusive<typeof start,string>();
  expect(next(core.range.RangeInclusive({start,last}))).toEqual(core.range.RangeInclusive({start:1n,last:u32.MAX}));
  if(false){
    // @ts-expect-error u32 and usize indices are separate domains
    convert(ops.RangeInclusive.new(max,max));
    // @ts-expect-error new core ranges have named bounds, not ops getters
    next(ops.RangeInclusive.new(last,start));
    // @ts-expect-error the converted endpoint is a bigint
    const invalid:number=span.end();
    void invalid;
  }
});

test("each range conversion runs with the scalar adapters in JIT and native code",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-idx-"));
  try{
    expect(similarity(source,code)).toBeGreaterThanOrEqual(.6);
    expect(auditProbe(dir,target).causes).toBe(0);
    const caller=join(import.meta.dir,"slice-index-aot.ts"),native=buildProbe(dir,caller);
    expect(native.causes,native.log).toBe(0);
    for(const argv of [[process.execPath,caller],[native.probe]]){
      const p=Bun.spawnSync(argv);
      expect(p.exitCode,p.stderr.toString()).toBe(0);
      expect(p.stdout.toString().trim().split(/\s+/)).toEqual(["9n","5n","RangeFull","1n","1n","5n","5n","5n","5n","1n","5n","5n"]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("generic trait names, signedness, debug checks and release wrapping",()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-index-"));
  try{
    for(const arch of ["arm64","x64"]){
      const cfg=hostCfg(arch),debug=arch==="arm64";
      if(!debug)cfg.delete("debug_assertions");
      const db=moduleIndex(compiler,work,cfg),dest=db.target(file);
      const render=(s:string)=>translate(s,dest,db.resolver(file,dest,()=>undefined,true));
      const ts=render(source);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      if(!debug){
        const entry=join(work,"release.ts");
        const config=join(work,"tsconfig.json");
        writeFileSync(config,JSON.stringify({compilerOptions:{paths:{"@rc2ts/slice":[join(root,"src/host-slice.ts")]}}}));
        writeFileSync(entry,ts+'\nconsole.log(Idx.usize(usize.MAX).plus(2n).index());\n');
        const native=buildProbe(work,entry,config);
        expect(native.causes,native.log).toBe(0);
        const p=Bun.spawnSync([native.probe]);
        expect(p.exitCode,p.stderr.toString()).toBe(0);
        expect(p.stdout.toString().trim()).toBe("1n");
        continue;
      }
      expect(code.endsWith(ts)).toBe(true);
      expect(render(source.replaceAll("Idx","Key").replace("Represents","🧮 Represents"))).toContain("class Key");
      for(const [before,after] of [
        ["self.index() + amount","self.index() - amount"],
        ["u32::MAX","u16::MAX"],
        ["self.start.index()","self.end.index()"],
        ["..=self.end.index()","..self.end.index()"],
        ["self.last.index()","self.start.index()"],
        ["ops::RangeFull;","ops::RangeTo;"],
        ["std::ops;","std::io;"],
      ]){
        const bad=source.replace(before,after);
        expect(bad).not.toBe(source);
        expect(()=>render(bad)).toThrow();
      }
    }
  }finally{rmSync(work,{recursive:true,force:true});}
},90_000);

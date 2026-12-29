import {stableHashSource} from "./stable-hash-source";
import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {SyntaxContext,assert_span_eq} from "../src/source";
import {FileName} from "../src/source-name";
import {auditProbe,buildProbe} from "./native-audit";
import * as suite from "../output/rustc_span/src/tests";
import {Span} from "../output/rustc_span/src/lib.trim";

const root=join(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
const id="rustc_span/src",file=join(compiler,id,"tests.rs"),target=join(output,id,"tests.ts");
const scanner=join(compiler,id,"analyze_source_file.rs"),scan=readFileSync(join(output,id,"analyze_source_file.ts"),"utf8");
const read=(f:string)=>readFileSync(f,"utf8"),source=read(file);

test("line, CRLF and trimming assertions preserve source data and test-only bindings",()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-sourcetests-"));
  try{
    const provider=join(compiler,"rustc_hashes/src/lib.rs"),hash=read(join(output,"rustc_hashes/src/lib.ts"));
    const {targets}=sourceOptions(["--compiler-targets"]);
    for(const arch of ["arm64","x64"]){
      const db=moduleIndex(compiler,work,hostCfg(arch),new Map(),"../rust/library",[],undefined,undefined,undefined,targets);
      const to=db.target(file);
      const render=(s:string,code=hash,bytes=scan)=>translate(s,to,
        db.resolver(file,to,f=>f===provider?code:f===scanner?bytes:undefined,true));
      const ts=render(source);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(read(target)).toEndWith(ts);
      expect(()=>render(source,hash,"")).toThrow();
      expect(()=>render(source,hash,scan.replace("export function analyze_source_file(","function analyze_source_file("))).toThrow();
      if(arch==="x64")continue;
      const changed=render(source.replaceAll("well_before","最早").replaceAll("hello world","你好🌲"));
      expect(changed).toContain("span(最早,");
      expect(changed).toContain("你好🌲");
      for(const [a,b] of [["999","65536"],["trim_start(other)","trim_start(start)"],["SourceFileHashAlgorithm::Sha256","SourceFileHashAlgorithm::Blake3"],
        ["RelativeBytePos(25)","BytePos(25)"],["SyntaxContext::root()","SyntaxContext::default()"],["nc.pos.0","nc.diff"]]){
        expect(source).toContain(a);
        expect(()=>render(source.replace(a,b)),a).toThrow();
      }
      expect(()=>render(source,hash.replace("get ZERO(): Hash64","get ONE(): Hash64"))).toThrow();
    }
  }finally{rmSync(work,{recursive:true,force:true});}
},150_000);

test("expanded inline spans reject unsupported representations and preserve hygiene",()=>{
  const a=Span.new(100,5,42,null),b=Span.new(100,115,99,null),c=Span.with_root_ctxt(16,60);
  expect(a.lo_hi()).toEqual([5,100]);
  expect(a.data().contains(c.data())).toBe(true);
  expect(a.contains(c)).toBe(true);
  expect(a.overlaps(b)).toBe(false);
  expect(a.overlaps_or_adjacent(b)).toBe(true);
  expect(a.with_hi(33).lo_hi()).toEqual([5,33]);
  expect(a.with_lo(7).lo_hi()).toEqual([7,100]);
  expect(a.trim_start(c)?.data().ctxt).toBe(42);
  expect(a.trim_end(c)?.data().ctxt).toBe(42);
  expect(a.shrink_to_lo().is_empty()).toBe(true);
  expect(a.shrink_to_hi().lo()).toBe(100);
  expect(Span.new(0,32767,65535,null).hi()).toBe(32767);
  expect(()=>Span.new(0,32768,0,null)).toThrow();
  expect(()=>Span.new_ordered(8,3,0,null)).toThrow();
  expect(()=>Span.new(-1,8,0,null)).toThrow();
  expect(()=>a.with_ctxt(65536)).toThrow();
  expect(()=>SyntaxContext.from_u32(0x20000000)).toThrow();
  expect(()=>assert_span_eq(a,a.with_ctxt(0))).toThrow();
  // @ts-expect-error unsupported parent must also be rejected at runtime
  expect(()=>Span.new(1,2,0,42)).toThrow();
});

test("upstream source tests execute with hashed and unhashed files on JIT and native",()=>{
  suite.test_trim();
  suite.test_lookup_line();
  suite.test_normalize_newlines();
  suite.test_unnormalized_source_length();
  const work=mkdtempSync(join(tmpdir(),"rc2ts-span-suite-aot-"));
  try{
    for(const path of [target,join(output,id,"lib.trim.ts"),join(output,id,"lib.partial.ts")])
      expect(auditProbe(work,path).causes).toBe(0);
    const caller=join(import.meta.dir,"span-tests-aot.ts"),native=buildProbe(work,caller);
    expect(native.causes,native.log).toBe(0);
    const jit=Bun.spawnSync([process.execPath,caller]),run=Bun.spawnSync([native.probe]);
    expect(jit.exitCode,jit.stderr.toString()).toBe(0);
    expect(run.exitCode,run.stderr.toString()).toBe(0);
    expect(run.stdout.toString()).toBe(jit.stdout.toString());
    expect(run.stdout.toString()).toContain("225 225 true");
  }finally{rmSync(work,{recursive:true,force:true});}
},150_000);

test("anonymous file IDs preserve all 64 bits and do not collide with paths",()=>{
  const name="原始碼🦀.rs";
  expect(FileName.Real(name)).toBe(name);
  const high=1n<<63n;
  const id=FileName.Anon({inner:high});
  expect(id).not.toBe(FileName.Anon({inner:high+1n}));
  expect(id).toBe(FileName.Anon({inner:high}));
  expect(id).not.toBe(FileName.Real(String(high)));
});

test("an empty destination builds the source projection and preserves independent or edited files",async()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-files-empty-"));
  try{
    const provider=join(compiler,"rustc_hashes/src/lib.rs");
    const {dep}=await stableHashSource(work);
    const {targets}=sourceOptions(["--compiler-targets"]);
    for(const arch of ["arm64","x64"]){
      const out=join(work,arch),config=join(out,"tsconfig.json");
      const db=moduleIndex(compiler,out,hostCfg(arch,"linux"),new Map(),"../rust/library",[dep],undefined,undefined,undefined,targets);
      const outputs=new Map<string,string>();
      for(const input of [provider,scanner,file]){
        const to=db.target(input);
        const ts=translate(read(input),to,db.resolver(input,to,f=>outputs.get(f),true));
        outputs.set(input,ts);
        await Bun.write(to,"// Generated by rc2ts.\n"+ts);
      }
      await db.writePaths(outputs);
      const fragment=join(out,id,"lib.partial.ts");
      const standalone=read(join(output,id,"lib.partial.ts")).replace(/^\/\/ Generated by rc2ts\.\n/,"");
      const portable=standalone.replace('"../../../src/source"','"@rc2ts/source"');
      expect(read(fragment)).toBe("// Generated by rc2ts.\n"+portable);
      expect(JSON.parse(read(config)).compilerOptions.paths["@rc2ts/source"][0]).toEndWith("/src/source.ts");
      const probe=auditProbe(work,db.target(file),config);
      expect(probe.causes,probe.log).toBe(0);
      await Bun.write(fragment,portable);
      await db.writePaths(outputs,true);
      expect(read(fragment)).toBe(portable);
      const original=portable+"// local change\n";
      await Bun.write(fragment,original);
      await expect(db.writePaths(outputs,true)).rejects.toThrow("保留手寫檔案");
      expect(read(fragment)).toBe(original);
    }
  }finally{rmSync(work,{recursive:true,force:true});}
},180_000);

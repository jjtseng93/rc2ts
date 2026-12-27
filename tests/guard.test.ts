import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {AtomicU32,Drop,Ordering,unwind as panic} from "../src/compat";
import {guardProgram} from "../src/guard-program";
import {translationIndex} from "../src/main";
import {configuredItems,hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

test("drop order, exactly one call, original panic payload and wrapping atomics",()=>{
  const log:string[]=[];
  class RecordDrop extends Drop {
    constructor(readonly name:string){super();}
    drop(){log.push(this.name);}
  }
  function run(arg:unknown,fail:boolean){
    return panic.catch_unwind(()=>{
      using before=new RecordDrop("before");
      using after=new RecordDrop("after");
      log.push("call");
      if(fail)panic.resume_unwind(arg);
      return arg;
    });
  }
  for(const payload of [{message:"🐝蜂"},null,undefined,0,false]){
    const a=run(payload,false),b=run(payload,true);
    expect(a.is_ok()).toBe(true);
    expect(a.unwrap()).toBe(payload);
    expect(b.is_err()).toBe(true);
    expect(b.unwrap_err()).toBe(payload);
    expect(log.splice(0)).toEqual(["call","after","before","call","after","before"]);
  }
  const count=AtomicU32.new(0xffff_ffff);
  expect(count.fetch_add(2,Ordering.Relaxed)).toBe(0xffff_ffff);
  expect(count.swap(4,Ordering.SeqCst)).toBe(1);
  expect(count.swap(0,Ordering.AcqRel)).toBe(4);
  expect(()=>count.swap(-1,Ordering.Relaxed)).toThrow();
});

test("forwarding macros clean up on panic and normal return for both target configurations",async()=>{
  const root=join(import.meta.dir,"../compiler"),dir=mkdtempSync(join(tmpdir(),"rc2ts-guard-"));
  try{
    const file=join(root,"rustc_codegen_gcc/tests/run/unwind_through_cleanups.rs"),source=readFileSync(file,"utf8");
    const opts=sourceOptions(["--compiler-targets","--library=../rust/library"]);
    for(const arch of ["arm64","x64"]){
      const cfg=hostCfg(arch),out=join(dir,arch),index=translationIndex(root,out,cfg,opts);
      const target=index.target(file),resolver=index.resolver(file,target,()=>undefined,true);
      const ts=translate(source,target,resolver);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("using _guard = new Guard()");
      const scope=resolver.recordIndex!().scope;
      const render=(text:string)=>guardProgram(configuredItems(rustTokens(text,"docs"),cfg).tokens,scope);
      for(const [before,after] of [
        ["std::hint::black_box","other::hint::black_box"],["impl Drop for Guard","impl Drop for Other"],
        ["fetch_add(1","fetch_add(-1"],["Ordering::Relaxed","Ordering::Unknown"],["let _guard = Guard","let _guard = Missing"],
        ["$next(value);","$next();"],["resume_unwind","other_operation"],["$attribute:meta","$attribute:ident"],
        ["inlined_1, thrower","inlined_1, missing"],["inlined_4(1)","inlined_4(0x7FFF)"],
      ])expect(render(source.replace(before,after)),after).toBeUndefined();
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const changed=source.replaceAll("Guard","守衛").replaceAll("level","轉發")
        .replace("inlined_4(1)","inlined_3(0)").replace('"inlined",','"內層🐝",')
        .replace("fetch_add(1","fetch_add(2");
      const cases=[[ts,"inlined: caught, 4 drops\noutlined: caught, 4 drops\n"],
        [render(changed)!,"內層🐝: not caught, 6 drops\noutlined: caught, 8 drops\n"]];
      for(const [code,want] of cases){
        await Bun.write(target,code);
        const {probe,causes,log}=buildProbe(dir,target,join(out,"tsconfig.json"));
        if(causes)throw Error(log);
        for(const cmd of [[process.execPath,target],[probe]]){
          const result=Bun.spawnSync(cmd,{cwd:out});
          if(result.exitCode!==0)throw Error(result.stderr.toString());
          expect(result.stdout.toString()).toBe(want);
        }
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},180_000);

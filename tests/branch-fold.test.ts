import {expect,test} from "bun:test";
import {existsSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {translationIndex} from "../src/main";
import {hostCfg} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";
import {passSources} from "./pass-sources";
import {Pass,SimplifyConstCondition as Kind} from "../output/rustc_mir_transform/src/simplify_branches";
import {PassCtx,specialize} from "../output/rustc_mir_transform/src";
import {onTrace,Vec} from "../src/flow";
import type {Session} from "../output/rustc_session/src/session.types";
import {MirStripDebugInfo} from "../output/rustc_session/src/config.MirStripDebugInfo.enum";
import {run} from "./branch-fold-aot";

const root=resolve(import.meta.dir,".."),compiler=join(root,"compiler");
const file=join(compiler,"rustc_mir_transform/src/simplify_branches.rs"),source=readFileSync(file,"utf8");

test("constant branches bind to checked guards and a real MIR patch queue",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-queue-"));
  try{
    const options=sourceOptions(["--compiler-targets"]),vec=join(dir,"thin-vec-0.2.21");
    const [tracing,hash,attr]=await passSources(dir);
    const macros=join(tracing,"src/macros.rs");
    await Bun.write(macros,readFileSync(macros,"utf8")+`
#[macro_export]
macro_rules! debug {
    ($($arg:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::DEBUG, $($arg)*) };
}
`);
    await Bun.write(join(vec,"Cargo.toml"),'[package]\nname="thin-vec"\nversion="0.2.21"\nedition="2021"\n');
    await Bun.write(join(vec,"src/lib.rs"),"pub struct ThinVec<T>(Vec<T>);");
    options.crateSources=[tracing,hash,attr,vec];
    for(const arch of ["arm64","x64"]){
      const index=translationIndex(compiler,join(root,"output"),hostCfg(arch,"linux"),options);
      const target=index.target(file);
      const r=index.resolver(file,target,dep=>{
        const path=index.target(dep);
        if(existsSync(path))return readFileSync(path,"utf8");
      },true);
      const ts=translate(source,target,r);
      expect(readFileSync(target,"utf8")).toEndWith(ts);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      for(const note of source.match(/\/\/[^\n]+/g)!)expect(ts).toContain(note);
      const gen=(text:string)=>translate(text,target,r);
      const changed=gen(source.replaceAll("SimplifyConstCondition","條件簡化").replaceAll("AfterConstProp","傳播")
          .replaceAll("try_get_const","常量").replaceAll("pre_place_const","前值").replace("Running","🦀 執行"));
      for(const text of ["enum 條件簡化","條件簡化.傳播","常量(","前值","🦀 執行"])expect(changed).toContain(text);
      for(const [before,after] of [
        ["pre_place_const.take()","pre_place_const.clone()"],["patch.apply(body);",""],["place_const == *place","place_const != *place"],
        ["try_eval_bool(tcx, typing_env)","try_eval_bits(tcx, typing_env)"],["target_for_value(constant)","otherwise()"],
        ["constant == expected","constant != expected"],["continue 'blocks","break 'blocks"],
      ]){
        const invalid=source.replace(before,after);
        expect(invalid).not.toBe(source);
        expect(()=>gen(invalid)).toThrow();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},180_000);

test("the patch queue folds assumptions, switch targets and asserts in JIT and Native AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-fold-"));
  try{
    for(const id of ["simplify_branches","simplify_branches.api"]){
      const {log,causes}=auditProbe(dir,join(root,"output/rustc_mir_transform/src/"+id+".ts"));
      expect(causes,log).toBe(0);
    }
    const entry=join(import.meta.dir,"branch-fold-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command,{cwd:dir});
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual([
        "1 Nop Return -1","0 - Unreachable -1","1 Assign Goto 1","1 Assign Goto 0",
        "2 Assign SwitchInt -1","0 - Assert -1","1 Assign Assert -1","0 - SwitchInt -1",
        "0 - Goto 2","0 - Assert -1",
      ]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

test("named phases retain profiler names, policy and source traces",()=>{
  const labels=["after-inst-simplify","after-const-prop","final"];
  for(const [i,tag] of [Kind.AfterInstSimplify,Kind.AfterConstProp,Kind.Final].entries()){
    const pass=new Pass(tag);
    expect(pass.name()).toBe("SimplifyConstCondition-"+labels[i]);
    expect(pass.profiler_name()).toBe("mir_pass_simplify_const_condition_"+labels[i].replaceAll("-","_"));
    const flags=new Vec<[string,boolean]>([[pass.name(),false]]);
    const session=Object.assign({} as Session,{
      opts:{unstable_opts:{mir_enable_passes:flags,mir_preserve_ub:false,mir_strip_debuginfo:MirStripDebugInfo.None}},
      mir_opt_level:()=>1,emit_lifetime_markers:()=>true,
    });
    const context=new PassCtx(session,0);
    expect(specialize(Pass)(pass,context)).toBe(false);
    expect(pass.policy(context)).toEqual({Optional:{enabled_by_default:true}});
  }
  const records:string[]=[],stop=onTrace(e=>records.push(e.pattern));
  try{run();}finally{stop();}
  expect(records).toContain("Running SimplifyConstCondition on {:?}");
});

test("queued block insertion and the branch pass share a typed mutable CFG in native code",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-edits-combined-"));
  try{
    const entry=join(import.meta.dir,"branch-fold-mixed-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    const result=Bun.spawnSync([probe],{cwd:dir});
    expect(result.exitCode,result.stderr.toString()).toBe(0);
    expect(result.stdout.toString().trim()).toBe("10");
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

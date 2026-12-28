import {passSources} from "./pass-sources";
import {expect,test} from "bun:test";
import {existsSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {cleanupPass} from "../src/cleanup-pass";
import {translationIndex} from "../src/main";
import {sourceOptions} from "../src/source-options";
import {matches} from "../src/nested-match";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";

const root=resolve(import.meta.dir,".."),compiler=join(root,"compiler");
const file=join(compiler,"rustc_mir_transform/src/cleanup_post_borrowck.rs");
const source=readFileSync(file,"utf8");

test("nested mutable tuple patterns preserve the binding, projection, guard and invalidation",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-graph-"));
  try{
    const options=sourceOptions(["--compiler-targets"]);
    const dep=join(dir,"thin-vec-0.2.21");
    await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="thin-vec"\nversion="0.2.21"\nedition="2021"');
    await Bun.write(join(dep,"src/lib.rs"),"pub struct ThinVec<T>(Vec<T>);");
    options.crateSources=[...await passSources(dir),dep];
    for(const arch of ["arm64","x64"]){
      const index=translationIndex(compiler,join(root,"output"),hostCfg(arch),options);
      const target=index.target(file);
      const r=index.resolver(file,target,dep=>{
        const path=index.target(dep);
        if(existsSync(path))return readFileSync(path,"utf8");
      },true);
      const ts=translate(source,target,r);
      expect(readFileSync(target,"utf8")).toEndWith(ts);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.60);
      expect(ts).toContain("invalidate_cfg_cache()");
      const emit=(s:string)=>cleanupPass(rustTokens(s,true),r.recordIndex!);
      const change=source.replaceAll("CleanupPostBorrowck","ResetAnalysis")
        .replaceAll("cast_kind","pointer_kind").replaceAll("invalidate_cfg =","changed =").replace("if invalidate_cfg","if changed");
      const renamed=emit(change)!;
      expect(renamed).toContain("class ResetAnalysis");
      expect(renamed).toContain("pointer_kind");
      expect(renamed).toContain("if (changed)");
      for(const [part,replacement] of [
        ["ref mut cast_kind @","ref cast_kind @"],["ref mut cast_kind @","ref mut cast_kind"],
        ["*cast_kind =","*another ="],["make_nop(true)","make_nop(false)"],
        ["kind.is_removed_after_analysis()","kind.unsupported()"],
        ["PointerCoercion::MutToConstPointer","PointerCoercion::ArrayToPointer"],
        ["BorrowKind::Fake(_)","BorrowKind::Shared(_)"],
        ["TerminatorKind::goto(real_target)","TerminatorKind::goto(imaginary_target)"],
        ["TerminatorKind::FalseEdge { real_target","TerminatorKind::FalseEdge { imaginary_target"],
        ["invalidate_cfg_cache()","clear()"],["if invalidate_cfg {","if true {"],
      ]){
        const bad=source.replace(part,replacement);
        expect(bad).not.toBe(source);
        let result;
        try{result=emit(bad);}catch(e){expect(e).toBeInstanceOf(SyntaxError);}
        expect(result).toBeUndefined();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},180_000);

test("unselected variants need no tuple while active numeric tags require a valid payload",()=>{
  const check=(data:unknown)=>matches({tag:"Cast",data},"Cast",0,1,2);
  expect(matches({tag:"Other"},"Cast",0,1,2)).toBe(false);
  for(const invalid of [null,0,{},[],[null],[0],[{}],[{tag:"1"}]])expect(()=>check(invalid)).toThrow(TypeError);
  expect(check([{tag:0}])).toBe(false);
  expect(check([{tag:2}])).toBe(true);
});

test("mixed cleanup mutates the original cast slot and only invalidates changed edges in JIT and Native",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-cleanup-"));
  try{
    for(const id of ["rustc_mir_transform/src/cleanup_post_borrowck","rustc_middle/src/mir/syntax.observed.StatementKind",
      "rustc_middle/src/mir/syntax.variants.TerminatorKind","rustc_middle/src/ty/adjustment.tags.PointerCoercion"]){
      const {log,causes}=auditProbe(dir,join(root,"output",id+".ts"));
      expect(causes,log).toBe(0);
    }
    const entry=join(import.meta.dir,"cleanup-pass-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const run=Bun.spawnSync(cmd,{cwd:root});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";

const compiler=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_lint/src/let_underscore",local="rustc_hir/src/hir.LocalSource";

test("source-checked let walkers use the declared symbol table and tested ADTs",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-walker-"));
  try{
    const index=moduleIndex(compiler,dir,hostCfg());
    const file=join(compiler,rel+".rs"),dest=index.target(file);
    const source=readFileSync(file,"utf8");
    const run=(s:string)=>translate(s,dest,index.resolver(file,dest,()=>undefined,true));
    const ts=run(source);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    const rs=readFileSync(join(compiler,"rustc_hir/src/hir.rs"),"utf8").match(/pub enum LocalSource \{[\s\S]*?\n\}/)![0];
    expect(similarity(rs,readFileSync(join(out,local+".ts"),"utf8"))).toBeGreaterThanOrEqual(.6);
    const renamed=source.replaceAll("SYNC_GUARD_SYMBOLS","LOCKS").replaceAll("is_sync_lock","locking")
      .replace("[Symbol; 3]","[Symbol; 4]").replace("rustc_span::sym::MutexGuard,","rustc_span::sym::MutexGuard, rustc_span::sym::Result,");
    expect(run(renamed)).toContain("LOCKS.some(");
    const more=source.replace("let can_use_init","let another = matches!(ty.kind(), ty::Adt(def, _) if cx.tcx.is_diagnostic_item(sym::Result, def.did())); let can_use_init")
      .replace("else if is_drop_guard {","else if another {");
    expect(run(more)).toContain("else if (another)");
    for(const [from,to] of [
      ["LocalSource::AsyncFn","LocalSource::Unknown"],["PatKind::Wild","PatKind::Tuple"],
      ["[Symbol; 3]","[Symbol; 4]"],["sym::MutexGuard","sym::UnknownGuard"],["ty::Adt(","ty::Param("],
      ["walk_always","walk_short"],["pat_ty(pat)","expr_ty(pat)"],["type_at(0)","type_at(1)"],
      ["let is_sync_lock","let top_level"],["is_assign_desugar:","unknown_field:"],
      ["NonBindingLet::DropType","NonBindingLet::SyncLock"],["shrink_to_hi()","shrink_to_lo()"]
    ]){
      expect(source).toContain(from);expect(()=>run(source.replace(from,to)),to).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("JIT and Native AOT retain nested locks and suppress nested drop ranges",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-pattern-"));
  try{
    for(const file of [rel,rel+".imports",local]){
      const audit=auditProbe(dir,join(out,file+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"lint-pattern-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual([
        "LET_UNDERSCORE_DROP DropType 2 false",
        "LET_UNDERSCORE_DROP_GUARD DropGuard 0 false",
        "LET_UNDERSCORE_LOCK SyncLock 0 false",
        "LET_UNDERSCORE_LOCK SyncLock 0 true"
      ]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

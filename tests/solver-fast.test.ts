import {test,expect} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {kindPredicates} from "../src/solver-kinds";
import {rerun} from "../src/solver-rerun";
import type {RecordScope} from "../src/record-index";
import {onSpan,onSpanTransition} from "../src/host-spans";
import {auditProbe,buildProbe} from "./native-audit";
import {passSources} from "./pass-sources";
import {Value,Delegate,State,type Ctx,verify} from "./solver-fast-aot";
import {impl} from "../output/rustc_type_ir/src/inherent.kind";
import {RerunCondition as R,GoalStalledOnOpaques as P,SucceededInErased as S} from "../output/rustc_type_ir/src/solve/mod.stalled";
import {rerunning_stalled_goal_may_make_progress} from "../output/rustc_next_trait_solver/src/solve/eval_ctxt/fast_path";
import {RerunDecision as D,should_rerun_after_erased_canonicalization as decide} from "../output/rustc_next_trait_solver/src/solve/eval_ctxt/mod.rerun";
import type {TypingMode} from "../output/rustc_next_trait_solver/src/solve/eval_ctxt/@fast_path";

const root=join(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
const read=(file:string)=>readFileSync(file,"utf8");
const ir="rustc_type_ir/src",evalDir="rustc_next_trait_solver/src/solve/eval_ctxt";
function fragments(){
  const impl=read(join(compiler,ir,"inherent.rs"));
  const main=read(join(compiler,evalDir,"mod.rs"));
  const tags=read(join(compiler,ir,"solve/mod.rs"));
  const outcomes=["RerunCondition","RerunReason","AccessedOpaques","SucceededInErased","GoalStalledOnOpaques","ComputeGoalFastPathOutcome"];
  const block=outcomes.map(name=>{
    const start=tags.search(RegExp("pub (enum|struct) "+name+" \\{"));
    if(start===-1)throw Error(name);
    return tags.slice(start,tags.indexOf("\n}",start)+2);
  });
  const head=main.indexOf("enum RerunDecision {");
  const rerun=main.slice(head,main.indexOf("/// Do not call this directly",head));
  return [
    [ir+"/inherent.kind.ts","use crate::{self as ty};"+impl.slice(impl.indexOf("fn is_ty_var("),impl.indexOf("fn has_unsafe_fields("))],
    [ir+"/solve/mod.stalled.ts",block.join("\n")],
    [evalDir+"/mod.rerun.ts","use rustc_type_ir::inherent::*;use rustc_type_ir::solve::{AccessedOpaques,RerunCondition};use rustc_type_ir::{Interner,MayBeErased,OpaqueTypeKey,TypingMode};"+rerun]
  ];
}
const file=join(compiler,evalDir,"fast_path.rs"),source=read(file);
const entry=join(output,evalDir,"fast_path.ts"),code=read(entry);

test("all nested and alternative kind predicates, including negative cases",()=>{
  for(const [tag,which] of [
    ["TyVar",0],["IntVar",1],["FloatVar",2],["FreshTy",-1],["FreshIntTy",-1],["FreshFloatTy",-1]
  ] as const){
    const value=new Value({tag:"Infer",value:{tag}});
    expect(impl.is_ty_var(value)).toBe(which===0);
    expect(impl.is_integral(value)).toBe(which===1);
    expect(impl.is_floating_point(value)).toBe(which===2);
    expect(impl.is_ty_error(value)||impl.is_fn_ptr(value)).toBe(false);
  }
  for(const tag of ["Bool","Int","Uint","Float","Error","FnPtr","Tuple"] as const){
    const value=new Value({tag});
    expect(impl.is_ty_var(value)).toBe(false);
    expect(impl.is_integral(value)).toBe(tag==="Int"||tag==="Uint");
    expect(impl.is_floating_point(value)).toBe(tag==="Float");
    expect(impl.is_ty_error(value)).toBe(tag==="Error");
    expect(impl.is_fn_ptr(value)).toBe(tag==="FnPtr");
  }
});

test("rerun priority and short circuiting across all evidence, modes and both sets of hidden types",()=>{
  const modes:TypingMode<Ctx>[]=[
    {tag:"Coherence"},{tag:"Typeck",defining_opaque_types_and_generators:[]},
    {tag:"PostTypeckThroughBorrowck",defining_opaque_types:[]},{tag:"PostBorrowck",defined_opaque_types:[]},
    {tag:"PostAnalysis"},{tag:"Codegen"},{tag:"Reflection"},{tag:"ErasedNotCoherence",data:null}
  ];
  for(const mode of modes){
    for(const rerun of [R.Never,R.AnyOpaqueHasInferAsHidden,R.InPostAnalysis,R.InPostAnalysisOrAnyOpaqueHasInferAsHidden,R.Always]){
      for(const infer of [false,true]){
        const value=new Value(infer?{tag:"Infer",value:{tag:"TyVar"}}:{tag:"Bool"});
        let calls=0;
        const kind=value.kind.bind(value);
        value.kind=()=>{calls++;return kind();};
        const run=()=>decide<Ctx>({reason:null,rerun},mode,[[{def_id:1,args:"🐚"},value]]);
        const checkType=mode.tag==="Typeck"&&(rerun===R.AnyOpaqueHasInferAsHidden||rerun===R.InPostAnalysisOrAnyOpaqueHasInferAsHidden);
        const post=mode.tag==="Codegen"||mode.tag==="PostAnalysis"||mode.tag==="Reflection";
        if(rerun===R.Never)expect(run()).toBe(D.No);
        else if(mode.tag==="Coherence")expect(run).toThrow();
        else if(mode.tag==="ErasedNotCoherence")expect(run()).toBe(D.EagerlyPropagateToParent);
        else if(rerun===R.Always||post&&rerun!==R.AnyOpaqueHasInferAsHidden||checkType&&infer)expect(run()).toBe(D.Yes);
        else expect(run()).toBe(D.No);
        expect(calls).toBe(checkType?1:0);
      }
    }
  }
  const d=new Delegate(),state=new State(),results:unknown[]=[],phases:string[]=[];
  d.mode={tag:"ErasedNotCoherence",data:null};
  state.opaques={tag:P.Yes,num_opaques_in_storage:1,previously_succeeded_in_erased:{
    tag:S.Yes,accessed_opaques:{reason:null,rerun:R.Always}
  }};
  const stop=onSpan(({field,value})=>{if(field==="return")results.push(value);});
  const exit=onSpanTransition((_,phase)=>phases.push(phase));
  try{
    expect(()=>rerunning_stalled_goal_may_make_progress<Ctx>(d,state)).toThrow("we never retry stalled queries");
    expect(()=>decide<Ctx>({rerun:R.Always,reason:null},{tag:"Coherence"},[])).toThrow();
  }finally{stop();exit();}
  expect(results).toEqual([D.EagerlyPropagateToParent]);
  expect(phases).toEqual(["enter","exit","enter","exit"]);
});

test("standalone helpers and a non-empty fast path run with no AOT causes",()=>{
  verify();
  const work=mkdtempSync(join(tmpdir(),"rc2ts-fast-"));
  try{
    for(const [path,rs] of [...fragments(),[evalDir+"/fast_path.ts",source]]){
      const ts=join(output,path);
      expect(similarity(rs,read(ts)),path).toBeGreaterThanOrEqual(.6);
      expect(auditProbe(work,ts).causes,path).toBe(0);
    }
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(code).toContain(line);
    const caller=join(import.meta.dir,"solver-fast-aot.ts"),native=buildProbe(work,caller);
    expect(native.causes,native.log).toBe(0);
    for(const cmd of [[process.execPath,caller],[native.probe]]){
      const run=Bun.spawnSync(cmd,{cwd:root});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
    }
  }finally{rmSync(work,{recursive:true,force:true});}
},120_000);

function edit(scope:RecordScope,name:string,change:(row:string[])=>void){
  const data=scope.source(),items=new Map(data.items),decl=items.get(name)!;
  const row=decl.row.slice();
  change(row);
  items.set(name,{...decl,row});
  return {...scope,source:()=>({...data,items})};
}
test("both targets reject wrong owner, enum arity, partial match and changed short circuit",async()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-stalled-"));
  try{
    const deps=await passSources(work),{targets}=sourceOptions(["--compiler-targets"]);
    const thin=join(work,"thin-vec");
    await Bun.write(join(thin,"Cargo.toml"),'[package]\nname="thin-vec"\nversion="0.2.21"\nedition="2021"');
    await Bun.write(join(thin,"src/lib.rs"),"pub struct ThinVec<T>(T);");
    for(const arch of ["arm64","x64"]){
      const index=moduleIndex(compiler,join(work,arch),hostCfg(arch),new Map(),"../rust/library",[...deps,thin],undefined,undefined,undefined,targets);
      const dest=index.target(file),resolver=index.resolver(file,dest,()=>undefined,true);
      const render=(s:string)=>translate(s,dest,resolver);
      expect(render(source)).toBe(code.replace(/^\/\/ Generated by rc2ts\.\n/,""));
      expect(render(source.replaceAll("compute_goal_fast_path_cold","run_cold"))).toContain("function run_cold<");
      const ctx=resolver.recordIndex!(),s=ctx.scope;
      const inherent=s.find(["rustc_type_ir","inherent","Ty"])!.owner;
      const kinds=inherent.find(["ty","TyKind"])!.owner;
      const changed=edit(kinds,"TyKind",row=>row.splice(row.indexOf("InferTy")+1,0,",","u32"));
      expect(()=>kindPredicates(ctx,{...inherent,find:path=>{
        const found=inherent.find(path);
        return found?.owner.id===kinds.id?{...found,owner:changed}:found;
      }})).toThrow("arity");
      const reruns=s.find(["RerunDecision"])!.owner;
      const broken=edit(reruns,"should_rerun_after_erased_canonicalization",row=>{
        row[row.indexOf("Never")]="Always";
      });
      expect(()=>rerun(ctx,broken,s.find(["Goal"])!.owner,"","")).toThrow();
      for(const [from,to] of [
        ["!delegate.is_sub_unification","delegate.is_sub_unification"],
        ["stalled_vars.iter().any","stalled_vars.iter().all"],
        ["HasChanged::No","HasChanged::Yes"],["Certainty::AMBIGUOUS","Certainty::Yes"],
        ["use crate::delegate","use other::delegate"],["ref opaques","opaques"],
        ["if !previous_erased_run_is_still_valid","if previous_erased_run_is_still_valid"],
      ]){
        expect(source).toContain(from);
        expect(()=>render(source.replaceAll(from,to)),from).toThrow();
      }
    }
  }finally{rmSync(work,{recursive:true,force:true});}
},120_000);

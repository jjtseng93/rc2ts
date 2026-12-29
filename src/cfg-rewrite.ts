import {read} from "./choice-head";
import {publishPortions} from "./collection-graph";
import {simplifyGraph} from "./cfg-simplifier";
import {traceOperation} from "./flow-bindings";
import {compactGraph} from "./graph-compact";
import {unitPass,type UnitPass} from "./index-pass";
import type {Row} from "./item-syntax";
import {verifyEvent} from "./linked-schema";
import {signature} from "./lint-handler";
import {find,same} from "./query-contract";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import type {Directives} from "./use";
import {indexedPolicy} from "./visitor-policy";
import {visitorSource} from "./visitor-source";
import {enumChoices} from "./walk-types";

function graph(pass:UnitPass,name:string){
  const {a,impl,ctx,scope}=pass;
  Object.assign(a,{field:"basic_blocks",header:"terminator",kind:"kind",items:"statements"});
  const p=indexedPolicy(ctx,impl,a);
  const b=find(scope,name),s=b.owner,mir=p.root.owner;
  need(s.parent?.()===scope.parent?.()&&b.name===name,"sibling graph operation");
  const cleanup=find(s,"remove_dead_blocks");
  need(cleanup.owner===s,"graph compaction");
  const g=compactGraph(ctx,cleanup,p,a);
  const {tags,graph,model,tagSpec}=p;
  checkSimilarity(tags.root.owner.id+"::"+a.choices,tags.source,tags.ts);
  ctx.provide(tags.root.owner,"variants."+a.choices,tags.ts,tagSpec);
  publishPortions(ctx,[...graph.portions,...model.portions]);
  const imports=`use itertools::Itertools as _;
use rustc_data_structures::thin_vec::ThinVec;
use rustc_index::bit_set::DenseBitSet;
use rustc_index::{Idx,IndexSlice,IndexVec};
use rustc_middle::mir::*;
use rustc_middle::ty::TyCtxt;
use smallvec::SmallVec;
use tracing::debug;
`;
  for(const line of ["use itertools::Itertools as _;","use rustc_data_structures::thin_vec::ThinVec;",
    "use rustc_index::bit_set::DenseBitSet;","use rustc_index::{Idx,IndexSlice,IndexVec};","use rustc_middle::mir::*;",
    "use rustc_middle::ty::{self,TyCtxt};","use smallvec::SmallVec;","use tracing::{debug,trace};"])signature(s,line);
  const it=s.find(["itertools","Itertools"]);
  need(it&&(it.external==="itertools::Itertools"||it.kind==="trait"&&it.owner.id==="itertools"&&
    it.owner.registry?.startsWith("itertools-")),"iterator extension");
  same(s,"TyCtxt",find(scope,"TyCtxt"));
  const term=find(s,"Terminator"),syntax=find(s,"TerminatorKind");
  signature(term.owner,"pub struct Terminator<'tcx>{pub source_info:SourceInfo,pub kind:TerminatorKind<'tcx>,}");
  need(term.owner.source().items.get("Terminator")?.attrs.some(row=>row[0]==="derive"&&row.includes("Clone")),"owned terminator");
  signature(term.owner,"pub fn goto(target:BasicBlock)->TerminatorKind<'tcx>{TerminatorKind::Goto{target,loop_hint_attrs:ThinVec::new()}}");
  signature(mir,"pub fn strip_nops(&mut self){self.retain_statements(|stmt|!matches!(stmt.kind,StatementKind::Nop))}");
  signature(mir,"pub fn typing_env(&self,tcx:TyCtxt<'tcx>)->TypingEnv<'tcx>");
  signature(mir.child("statement"),"pub fn ty<D:?Sized>(&self,local_decls:&D,tcx:TyCtxt<'tcx>)->PlaceTy<'tcx> where D:HasLocalDecls<'tcx>");
  signature(find(s,"TyCtxt").owner.parent?.()?.child("util"),"pub fn needs_drop(self,tcx:TyCtxt<'tcx>,typing_env:ty::TypingEnv<'tcx>)->bool");
  const phase=find(s,"MirPhase"),arms=enumChoices(syntax);
  signature(phase.owner,"pub enum MirPhase{Built,Analysis(AnalysisPhase),Runtime(RuntimePhase),}");
  need(arms.get("Drop")?.fields?.has("place")&&arms.get("Drop")?.fields?.has("target")&&arms.has("SwitchInt"),"drop and switch edges");
  const ts=simplifyGraph(b,ctx.relative(s,"cfg_inputs"),imports);
  const api=ctx.provide(s,"cfg_inputs",`import type {TyCtxt as Base} from "./@pass_manager";
import {BasicBlock as Block,type Body as Graph,type BasicBlockData as Data} from "${g.api}";
import {ThinVec,type Iterator} from "@rc2ts/collections";
import type {Statement,StmtDebugInfos} from "@/rustc_middle/mir/statement";
export {StmtDebugInfos} from "@/rustc_middle/mir/statement";
export {ThinVec,Lifo as SmallVec,DenseBitSet} from "@rc2ts/collections";
export {traversal} from "${g.api}";
export {remove_dead_blocks_with_reachable} from "${g.spec}";
export {Option,Some,None} from "@rc2ts/compat";
export {debug} from "@rc2ts/host";
export type BasicBlock=Block;
export const BasicBlock={MAX:Block.new(Block.max),new(i:number){return Block.new(i);}};
export const START_BLOCK=Block.ZERO;
export const MirPhase={Built:"Built",Analysis:"Analysis",Runtime:"Runtime"} as const;
export const IndexVec={from_elem(n:number,blocks:{len():number}){const out=new Uint32Array(blocks.len());if(n)out.fill(n);return out;}};
type Go={tag:"Goto";target:Block;loop_hint_attrs:ThinVec<unknown>};
export const TerminatorKind={
    Goto(data:Omit<Go,"tag">):Go{return {tag:"Goto",target:data.target,loop_hint_attrs:data.loop_hint_attrs};},
    goto(target:Block):Go{return TerminatorKind.Goto({target,loop_hint_attrs:ThinVec.new()});}
};
interface Exit{source_info:{span:bigint;scope:number}}
type Fields<T>={
    statements:ThinVec<Statement<T>>;
    after_last_stmt_debuginfos:StmtDebugInfos<T>;
    strip_nops():void;
};
export type TyCtxt<T>=Base<T>;
export type Terminator<T>=Exit&{
    clone():Terminator<T>;
    kind:Go|{tag:"Drop";target:Block;place:{ty(decls:object,tcx:TyCtxt<T>):{ty:{needs_drop(tcx:TyCtxt<T>,env:object):boolean}}}}|
        {tag:Exclude<Data<T>["terminator"]["kind"]["tag"],"Goto"|"Drop">};
    successors():Iterator<Block>;
    successors_mut(f:(b:Block)=>Block):void;
};
type Active<T>=Fields<T>&{terminator:Terminator<T>};
export type BasicBlockData<T>=Active<T>;
export interface IndexSlice<T>{
    indices():Iterable<Block>;
    len():number;
    at(i:Block):BasicBlockData<T>;
    iter_mut():Iterable<BasicBlockData<T>>;
    shrink_to_fit():void;
}
export type Body<T>={
    phase:{tag:keyof typeof MirPhase};
    local_decls:object;
    typing_env(tcx:TyCtxt<T>):object;
    basic_blocks:{
        as_mut_preserves_cfg():IndexSlice<T>;
        as_mut():Active<T>[];
    };
}&Graph<T>;
`);
  return {api,spec:ctx.provide(s,"cfg",ts)};
}
function parse(row:Row){
  const a=read(row,`
    pub(super) struct @pass;
    impl<'tcx> crate::MirPass<'tcx> for @pass{
      fn run_pass(&self,tcx:TyCtxt<'tcx>,body:&mut Body<'tcx>){
        trace!(@@start,body.source);
        let @env=body.typing_env(tcx);
        let mut @dirty=false;
        for @block in body.basic_blocks.as_mut(){
          let terminator=&mut @block.terminator;
          let TerminatorKind::Drop{place,target,..}=terminator.kind else{continue};
          let ty=place.ty(&body.local_decls,tcx).ty;
          if ty.needs_drop(tcx,@env){continue;}
          debug!(@@log,target);
          terminator.kind=TerminatorKind::goto(target);
          @dirty=true;
        }
        if @dirty{@simplify(tcx,body);}
      }
      fn policy(&self,_ctx:&crate::PassCtx<'_>)->PassPolicy{PassPolicy::optional(true)}
    }`);
  for(const msg of [a.start,a.log])need(/^"[^"\\{}]*\{:\?\}[^"\\{}]*"$/.test(msg[0]),"drop log");
  const names=new Set("tcx body debug trace place target ty terminator Body TyCtxt TerminatorKind PassPolicy crate".split(" "));
  for(const key of ["pass","env","dirty","block","simplify"]){
    const id=typeName(a[key][0]);
    need(!names.has(id),"drop binding collision");
    names.add(id);
  }
  return {a};
}
function imports(d:Directives,name:string){
  const names=new Set(["rustc_middle::mir","rustc_middle::ty::TyCtxt","tracing::debug","tracing::trace","crate::PassPolicy"]);
  let helper=false;
  for(const u of d.uses){
    const path=u.path.join("::");
    need(!u.extern&&!u.vis&&u.glob===(path==="rustc_middle::mir")&&(u.glob||u.local===u.path.at(-1)),"graph pass import");
    if(!helper&&path.startsWith("super::")&&u.local===name)helper=true;
    else need(names.delete(path),"graph imports "+path);
  }
  need(!names.size&&helper&&!d.modules.length,"missing graph pass imports");
}
export function dropRewrite(tokens:Row,get:()=>RecordIndex){
  if(!["needs_drop","typing_env","goto","Drop","debug","PassPolicy"].every(k=>tokens.includes(k)))return;
  const {a,d,notes,emit}=visitorSource(tokens,parse),pass=unitPass(tokens,get);
  need(pass,"drop rewrite unit pass");
  imports(d,a.simplify[0]);
  traceOperation(pass.scope,"trace",[a.start[0],",","body",".","source"]);
  verifyEvent(pass.scope,"debug",[a.log[0],",","target"]);
  const g=graph(pass,a.simplify[0]);
  const flow="@rc2ts/flow";
  return notes(0,"use")+emit`import {Body,TyCtxt,TerminatorKind,debug} from "${g.api}";
import {trace} from "${flow}";
import {@simplify} from "${g.spec}";
import * as crate from ".";
import {PassPolicy} from ".";

${notes(0,"struct")}export class @pass<tcx> extends crate.MirPass<tcx,Body<tcx>>{
    readonly type_name="@pass";
    run_pass(tcx:TyCtxt<tcx>,body:Body<tcx>){
        trace(${a.start[0]})?.([body.source]);
        let @env=body.typing_env(tcx);
        let @dirty=false;
        for(let @block of body.basic_blocks.as_mut()){
            let terminator=@block.terminator;
            if(terminator.kind.tag!=="Drop")continue;
            let {place,target}=terminator.kind;
            let ty=place.ty(body.local_decls,tcx).ty;
            if(ty.needs_drop(tcx,@env)){
                continue;
            }
            debug(${a.log[0]})?.([target]);
            terminator.kind=TerminatorKind.goto(target);
            @dirty=true;
        }
${notes(8,"if","dirty")}        if(@dirty){
            @simplify(tcx,body);
        }
    }
    policy(_ctx:crate.PassCtx<unknown>){
        return PassPolicy.optional(true);
    }
}
${notes(0)}`;
}

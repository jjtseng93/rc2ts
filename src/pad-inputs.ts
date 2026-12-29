import type {RecordIndex} from "./record-index";
import type {Directives} from "./use";
import {need} from "./traversal-model";
import {find,same,inputMethod} from "./query-contract";
import {signature} from "./lint-handler";
import {enumChoices} from "./walk-types";
import {instanceMir} from "./instance-bodies";
import {instanceNames} from "./instance-names";
import {sharedMir} from "./patch-env";

export function padInputs(ctx:RecordIndex,d:Directives){
  const s=ctx.scope,root=s.parent?.(),patch=find(s,"MirPatch").owner;
  const names=new Set(["rustc_index::bit_set::DenseBitSet","rustc_middle::mir::*","rustc_middle::ty","rustc_middle::ty::Instance",
    "rustc_middle::ty::TyCtxt","tracing::debug","tracing::instrument","crate::PassPolicy",patch.id.replace(/^[^:]+/,"crate")+"::MirPatch"]);
  for(const u of d.uses){
    const path=u.path.join("::")+(u.glob?"::*":"");
    need(!u.vis&&!u.extern&&names.delete(path)&&(u.glob||u.local===u.path.at(-1)),"landing pad import "+path);
  }
  need(!names.size&&!d.modules.length&&["Option","Some","None","matches"].every(k=>s.prelude(k)),"landing pad prelude");
  need(root&&root===patch.parent?.()&&ctx.load(patch)?.includes("export class MirPatch<"),"MIR patch");
  const mir=find(s,"Body").owner,op=mir.child("statement"),term=mir.child("terminator"),trav=find(s,"traversal::postorder").owner;
  need(mir.id==="rustc_middle::mir"&&op&&term&&trav===mir.child("traversal")&&ctx.load(trav)?.includes("export function postorder<"),"postorder");
  const trace=s.macro(["tracing","debug"]),instrument=s.macro(["tracing","instrument"]);
  need(trace?.owner.id==="tracing::macros"&&instrument?.owner.id==="tracing_attributes","tracing macros");
  const owner=find(s,"Instance").owner;
  same(s,"ty::Instance",find(s,"Instance"));
  for(const k of ["BasicBlockData","BasicBlock","UnwindAction","TerminatorKind","Rvalue","StatementKind"])same(mir,k,find(s,k));
  signature(patch,"pub(crate) fn resume_block(&mut self)->BasicBlock");
  signature(mir,"pub fn def_id(&self)->DefId");
  signature(mir.child("basic_blocks"),"pub fn as_mut(&mut self)->&mut IndexVec<BasicBlock,BasicBlockData<'tcx>>{self.invalidate_cfg_cache();&mut self.basic_blocks}");
  signature(trav,"pub fn postorder<'a,'tcx>(body:&'a Body<'tcx>,)->impl Iterator<Item=(BasicBlock,&'a BasicBlockData<'tcx>)>+ExactSizeIterator+DoubleEndedIterator{reverse_postorder(body).rev()}");
  signature(term,"pub fn successors(&self)->Successors<'_>{self.kind.successors()}");
  signature(term,"pub fn successors_mut<'a>(&'a mut self,f:impl FnMut(&'a mut BasicBlock)){self.kind.successors_mut(f)}");
  signature(term,"pub fn unwind_mut(&mut self)->Option<&mut UnwindAction>{self.kind.unwind_mut()}");
  signature(op,"pub fn ty<D:?Sized>(&self,local_decls:&D,tcx:TyCtxt<'tcx>)->PlaceTy<'tcx> where D:HasLocalDecls<'tcx>,");
  inputMethod(ctx,op,"impl<'tcx> Place<'tcx>","fn as_local(&self)->Option<Local>");
  signature(find(s,"UnwindAction").owner,"pub enum UnwindAction{Continue,Unreachable,Terminate(UnwindTerminateReason),Cleanup(BasicBlock),}");
  const manager=find(s,"crate::PassCtx").owner,session=find(manager,"Session").owner;
  signature(manager,"impl std::ops::Deref for PassCtx<'_>{type Target=Session;fn deref(&self)->&Self::Target{self.session}}");
  signature(session,"pub fn panic_strategy(&self)->PanicStrategy");
  signature(find(session,"PanicStrategy").owner,"pub fn unwinds(self)->bool");
  signature(owner,"DropGlue(DefId,Option<Ty<'tcx>>),");
  sharedMir({...ctx,scope:patch});
  const {fields,instance,env,inputs,bind}=instanceMir(ctx);
  const {api,spec}=instanceNames({...ctx,scope:owner});
  const p=ctx.relative(patch),order=ctx.link(trav);
  const tags=(key:string)=>[...enumChoices(find(s,key)).keys()].map(k=>k+":"+JSON.stringify(k)).join(",");
  ctx.provide(s,"api",`import * as p from "${p}.inputs";
import type * as t from "${order}/@imports";
import type {TyCtxt as Query,DefId} from "${fields}";
import {Bound,InstanceKind} from "${fields}";
import type {Instance as Receiver,CallKind} from "${instance}";
import {Instance as Glue} from "${spec}";
import type * as r from "${api}";
import type {Interner,TypeFoldable} from "${inputs}";
import {impl} from "${bind}";

import type {TyCtxt as Pass} from "./@pass_manager";
import type {PassCtx} from ".";
import type {SliceView} from "@rc2ts/collections";
export {DenseBitSet} from "@rc2ts/collections";
export {type Option,type bool,Some,None} from "@rc2ts/compat";
export {debug} from "@rc2ts/flow";
export * as traversal from "${order}";
export {MirPatch} from "${p}";
export {BasicBlock} from "${p}.inputs";
export type Session<T>={deref():{panic_strategy():{unwinds():boolean}}}&PassCtx<T>;
export type Ty<T>=r.Ty<T>&TypeFoldable<Interner,Ty<T>>;
type Projection={tag:"Shim";shim:{tag:string;ty?:unknown}}|{tag:Exclude<CallKind<unknown>["tag"],"Shim">};
type Resolved<T>=r.Instance<T>&{def:Projection};
export function checkDef<T>(value:r.Instance<T>&{def?:unknown}):asserts value is Resolved<T>{
    if(!value.def||typeof value.def!=="object"||!("tag" in value.def))throw TypeError("missing InstanceKind");
    if(typeof value.def.tag!=="string"||!Object.hasOwn(InstanceKind,value.def.tag))throw TypeError("invalid InstanceKind");
    if(value.def.tag==="Shim"){
        if(!("shim" in value.def)||!value.def.shim||typeof value.def.shim!=="object")throw TypeError("missing Shim");
        const shim=value.def.shim;
        if(!("tag" in shim)||typeof shim.tag!=="string"||shim.tag==="DropGlue"&&!("ty" in shim))throw TypeError("missing ShimKind");
    }
}
export type TyCtxt<T>=Query<T>&Pass<T>&r.TyCtxt<T>;
export type Instance<T>=Receiver<T>;
export const Instance=Glue;
export namespace ty{
    export type TypingEnv<T>=import("${env}").TypingEnv<T>;
    export const EarlyBinder={
        bind<T>(cx:TyCtxt<T>,value:Ty<T>){
            return new Bound<T,Ty<T>>(new impl<Interner,Ty<T>>().bind(cx,value).value);
        }
    };
    export const ShimKind={DropGlue:"DropGlue"} as const;
    export const InstanceKind={Shim:"Shim"} as const;
}
export const TerminatorKind={${tags("TerminatorKind")}} as const;
export const StatementKind={${tags("StatementKind")}} as const;
export const Rvalue={${tags("Rvalue")}} as const;
export const UnwindAction={Cleanup:"Cleanup",Continue:{tag:"Continue",data:undefined}} as const;
type Action={tag:"Cleanup";data:p.BasicBlock}|{tag:"Continue"|"Unreachable"}|{tag:"Terminate";data:p.UnwindTerminateReason};
type Kind<T>=p.TerminatorKind<T>&({tag:"Drop";place:{ty(body:Body<T>,tcx:TyCtxt<T>):{ty:Ty<T>}}}|{tag:Exclude<p.TerminatorKind<T>["tag"],"Drop">});
export interface Terminator<T> extends p.Terminator<T>{
    kind:Kind<T>;
    successors():t.Successors&{all(predicate:(bb:p.BasicBlock)=>boolean):boolean};
    successors_mut(f:(bb:p.BasicBlock)=>p.BasicBlock):void;
    unwind_mut():{value:Action}|null;
}
type Statement<T>=p.Statement<T>&{kind:{kind:"Assign";Assign:{lhs:{as_local():p.Local|null}}}|{kind:Exclude<p.StatementKind<T>["kind"],"Assign">}};
export interface BasicBlockData<T> extends p.BasicBlockData<T>{
    statements:Statement<T>[];
    terminator:Terminator<T>;
    mono_successors(tcx:t.TyCtxt<T>,instance:t.Instance<T>):t.Successors;
}
type Entry<T>={bb:p.BasicBlock;block:BasicBlockData<T>};
export interface Body<T> extends p.Body<T>{
    source:{def_id():DefId};
    at(bb:p.BasicBlock):BasicBlockData<T>;
    basic_blocks:{
        len():number;
        at(bb:p.BasicBlock):BasicBlockData<T>;
        iter_enumerated():readonly Entry<T>[];
        reverse_postorder():SliceView<p.BasicBlock>;
        as_mut():p.BasicBlockData<T>[];
        as_mut_preserves_cfg():p.BasicBlockData<T>[];
    }
}
`);
  return ctx.relative(s,"api");
}

import {read,type Captures} from "./choice-head";
import type {RecordIndex,RecordScope} from "./record-index";
import type {Directives} from "./use";
import {signature} from "./lint-handler";
import {need} from "./traversal-model";
import {entries,find,same} from "./query-contract";
import {verifyConstContext} from "./drop-visit-inputs";
import {constGate} from "./drop-qualifications";

// Validate the original type dependencies and all query signatures
// before describing caller-owned type, body and diagnostic handles.
function closureQueries(s:RecordScope){
  const tcx=find(s,"TyCtxt").owner,ty=tcx.parent?.(),queries=ty?.parent?.()?.child("queries");
  signature(tcx,"pub fn dcx(self)->DiagCtxtHandle<'tcx>");
  same(tcx,"DiagCtxtHandle",find(s,"DiagCtxtHandle"));
  signature(queries,"query asyncness(key:DefId)->ty::Asyncness");
  signature(queries,"query fn_sig(key:DefId)->ty::EarlyBinder<'tcx,ty::PolyFnSig<'tcx>>");
  signature(queries,"query type_of(key:DefId)->ty::EarlyBinder<'tcx,Ty<'tcx>>");
  signature(ty,"impl Asyncness{pub fn is_async(self)->bool");
  signature(ty?.child("util"),"pub fn is_closure_like(self,def_id:DefId)->bool");
  const sty=ty?.child("sty");
  need(sty,"missing type operations");
  signature(sty,"pub type PolyFnSig<'tcx> = Binder<'tcx,FnSig<'tcx>>;");
  signature(sty,"pub fn kind(self)->TyKind<'tcx>");
  const kind=find(sty,"ir::TyKind"),ir=kind.owner.parent?.();
  signature(kind.owner,"Closure(I::ClosureId,I::GenericArgs)");
  signature(ir?.child("binder"),"pub fn instantiate_identity(self)->Unnormalized<I,T>");
  signature(ir?.child("unnormalized"),"pub fn skip_norm_wip(self)->T");
  signature(ty?.child("generic_args"),"pub fn as_closure(self)->ClosureArgs<TyCtxt<'tcx>>");
  signature(kind.owner.child("closure"),"pub fn sig(self)->ty::Binder<I,ty::FnSig<I>>");
  return [...entries(kind).keys()].filter(x=>x!=="Closure").map(k=>JSON.stringify(k)).join("|");
}

// Out-of-line declarations introduce module names. Verify visibility
// against the actual resolver, and publish only the named trait export.
// Bodies of the child modules are checked independently.
function traitExport(ctx:RecordIndex,a:Captures,d:Directives){
  const s=ctx.scope,modules=s.source().modules,seen=new Set<string>();
  for(const m of d.modules){
    const child=s.child(m.name);
    need(!m.body&&!m.path&&!m.includeDir&&!seen.has(m.name)&&modules.get(m.name)?.vis===m.vis&&
      child?.local&&child.parent?.()===s&&child.file!==s.file,"const child module "+m.name);
    seen.add(m.name);
  }
  const [u]=d.uses;
  need(seen.size===modules.size&&d.uses.length===1&&u.vis==="pub"&&!u.glob&&!u.extern&&
    u.path.length===3&&u.path[0]==="self"&&u.path[2]===u.local,"expected a named trait re-export");
  const child=s.child(u.path[1]),b=find(s,u.local);
  need(child&&child===b.owner&&b.kind==="trait"&&b.name===u.local&&modules.get(u.path[1])?.vis==="pub","public trait source");
  same(child,a.ConstCx[0],find(s,a.ConstCx[0]));
  const decl=child.source().items.get(b.name);
  need(decl?.vis==="pub","trait visibility");
  read(decl.row.slice(decl.start),`trait @key{
    const ANALYSIS_NAME:&'static str;
    const IS_CLEARED_ON_MOVE:bool;
    const ALLOW_PROMOTED:bool;
    fn in_qualifs(qualifs:&ConstQualifs)->bool;
    fn in_any_value_of_ty<'tcx>(cx:&ConstCx<'_,'tcx>,ty:Ty<'tcx>)->bool;
    fn is_structural_in_adt_value<'tcx>(cx:&ConstCx<'_,'tcx>,adt:AdtDef<'tcx>)->bool;
  }`);
  signature(find(child,"ConstQualifs").owner,"pub struct ConstQualifs{pub has_mut_interior:bool,pub needs_drop:bool,pub needs_non_const_drop:bool,pub tainted_by_errors:Option<ErrorGuaranteed>,}");
  for(const t of ["Ty","AdtDef"])same(child,t,find(s,"ty::"+t));
  const trait=b.name;
  const qualif=ctx.inputs(child,`import type {ConstCx} from "${ctx.relative(s)}";
import type {ConstQualifs,Ty,AdtDef} from "${ctx.relative(s,"api")}";
export interface ${trait}{
    readonly ANALYSIS_NAME:string;
    readonly IS_CLEARED_ON_MOVE:boolean;
    readonly ALLOW_PROMOTED:boolean;
    in_qualifs(qualifs:ConstQualifs):boolean;
    in_any_value_of_ty<tcx>(cx:ConstCx<unknown,tcx>,ty:Ty<tcx>):boolean;
    is_structural_in_adt_value<tcx>(cx:ConstCx<unknown,tcx>,adt:AdtDef<tcx>):boolean;
}
`);
  return {trait,qualif};
}

export function contextInputs(ctx:RecordIndex,a:Captures,d:Directives,modules:Directives){
  const s=ctx.scope,names=new Map([
    ["rustc_attr_ir::find_attr","find_attr"],["rustc_errors::DiagCtxtHandle","DiagCtxtHandle"],
    ["rustc_hir","hir"],["rustc_hir::def_id::DefId","DefId"],["rustc_hir::def_id::LocalDefId","LocalDefId"],
    ["rustc_middle::mir","mir"],["rustc_middle::ty","ty"],["rustc_middle::ty::PolyFnSig","PolyFnSig"],
    ["rustc_middle::ty::TyCtxt","TyCtxt"],["rustc_span::Symbol","Symbol"],["rustc_span::bug","bug"],
  ]);
  for(const u of d.uses){
    const path=u.path.join("::");
    need(!u.glob&&!u.vis&&!u.extern&&u.local===names.get(path),"invalid const context use "+path);
    names.delete(path);
  }
  need(!names.size&&!d.modules.length,"missing context input");
  const exp=traitExport(ctx,a,modules);
  verifyConstContext(s);
  const context=find(s,"hir::ConstContext");
  signature(find(context.owner,"Mutability").owner,"pub enum Mutability{Not,Mut,}");
  const tags=[...entries(context).keys()].map((name,i)=>name+":"+i).join(",");
  const other=closureQueries(s),gate=constGate(s,a);
  return {...exp,api:ctx.provide(s,"api",`export const RustcAllowConstFnUnstable=${gate};
export type OtherKind=${other};
import type {Span,Symbol,ErrorGuaranteed} from "types/rustc_span";
import type {ThinVec} from "@rc2ts/collections";
import type {TypingEnv} from "types/rustc_middle/ty";
import type {DiagCtxtHandle} from "types/rustc_errors";
export type {AdtDef} from "types/rustc_middle/ty";
export type {DiagCtxtHandle,Symbol};
export {expect} from "@rc2ts/collections";
export {type bool,type Option,bug,find_data_attr} from "@rc2ts/compat";

export namespace hir{
    export const ConstContext={${tags}} as const;
    export type ConstContext=
        |typeof ConstContext.ConstFn
        |{tag:typeof ConstContext.Static;mutability:"Mut"|"Not"}
        |{tag:typeof ConstContext.Const;allow_const_fn_promotion:boolean};
}
export namespace mir{
    export interface Body<tcx>{
        source:{def_id():DefId};
        typing_env(tcx:TyCtxt<tcx>):TypingEnv<tcx>;
    }
}
export namespace ty{
    export type TypingEnv<tcx>=import("types/rustc_middle/ty").TypingEnv<tcx>;
}
export interface ConstQualifs{
    has_mut_interior:boolean;
    needs_drop:boolean;
    needs_non_const_drop:boolean;
    tainted_by_errors:ErrorGuaranteed|null;
}
declare const signature:unique symbol;
export type PolyFnSig<tcx>={readonly [signature]:tcx};
export interface EarlyBinder<T>{instantiate_identity():{skip_norm_wip():T}}
export interface Ty<tcx>{
    kind():{tag:"Closure";args:{as_closure():{sig():PolyFnSig<tcx>}}}|{tag:OtherKind};
}
export type Attribute=
    |{tag:0;v0:number|{tag:number}|{tag:typeof RustcAllowConstFnUnstable;v0:ThinVec<Symbol>;v1:Span}}
    |{tag:1|2};
export interface LocalDefId{
    get_attrs(tcx:TyCtxt<unknown>):readonly Attribute[];
    to_def_id():DefId;
}
export interface DefId{
    expect_local():LocalDefId;
    is_local():boolean;
}
export interface TyCtxt<tcx>{
    dcx():DiagCtxtHandle<tcx>;
    hir_body_const_context(id:LocalDefId):hir.ConstContext|null;
    sess:{opts:{unstable_opts:{force_unstable_if_unmarked:boolean}}};
    features():{staged_api():boolean};
    trait_of_assoc(id:DefId):DefId|null;
    is_const_trait(id:DefId):boolean;
    lookup_const_stability(id:DefId):{is_const_stable():boolean;const_stable_indirect:boolean}|null;
    intrinsic(id:DefId):{const_stable_indirect:boolean}|null;
    asyncness(id:LocalDefId):{is_async():boolean};
    is_closure_like(id:DefId):boolean;
    type_of(id:DefId):EarlyBinder<Ty<tcx>>;
    fn_sig(id:DefId):EarlyBinder<PolyFnSig<tcx>>;
}
`)};
}

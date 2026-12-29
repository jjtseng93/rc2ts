import {basename} from "node:path";
import {engineInputs} from "./bound-engine";
import {definition} from "./expansion-bridge";
import {derivedVisit} from "./inherent-bindings";
import {dummyBinder} from "./inherent-cast";
import {attributePatterns} from "./lint-find";
import {signature,variantTags} from "./lint-handler";
import {find,same} from "./query-contract";
import type {RecordIndex} from "./record-index";
import {rustTokens} from "./rust";
import {checkSimilarity} from "./similarity";
import {queryEnvironment} from "./temp-projections";
import {need} from "./traversal-model";
import type {Directives} from "./use";

// As in the projection-clause path, only the selected payload is visited
// by the two wrapping enums. Keep Binder::dummy and the blanket Upcast
// at their declaration sites, including the escaping-variable check.
function wellFormedCast(ctx:RecordIndex){
  const s=ctx.scope,tcx=find(s,"TyCtxt");
  const middle=definition(s,"ty::Predicate","struct","rustc_middle::ty::predicate");
  const clause=find(middle,"ir::ClauseKind"),pred=find(middle,"ir::PredicateKind");
  need(pred.owner===clause.owner&&derivedVisit(pred,true)&&derivedVisit(clause,true),"predicate visitors");
  signature(pred.owner,"Clause(ClauseKind<I>),");
  signature(clause.owner,"WellFormed(I::Term),");
  signature(tcx.owner.child("impl_interner"),"type Term=ty::Term<'tcx>;");
  same(middle,"TyCtxt",tcx);
  const source=["pub type ClauseKind<'tcx>=ir::ClauseKind<TyCtxt<'tcx>>;",
    "pub type PredicateKind<'tcx>=ir::PredicateKind<TyCtxt<'tcx>>;",
    `impl<'tcx> UpcastFrom<TyCtxt<'tcx>, ClauseKind<'tcx>> for Predicate<'tcx> {
      fn upcast_from(from: ClauseKind<'tcx>, tcx: TyCtxt<'tcx>) -> Self {
          tcx.mk_predicate(ty::Binder::dummy(PredicateKind::Clause(from)))
      }
    }`];
  for(const part of source)signature(middle,part);
  const up=definition(middle,"UpcastFrom","trait","rustc_type_ir::upcast");
  const binder=dummyBinder(ctx,tcx,find(middle,"ir::Binder"));
  const upcast=ctx.link(up);
  const spec=ctx.provide(middle,"wf",`import type {Binder} from "${binder}"
export * as ty from "${binder}"
export type {UpcastFrom} from "${upcast}"
export interface Term{has_escaping_bound_vars():boolean}
export interface TyCtxt<C> {
    readonly BoundVarKinds:readonly []
    mk_predicate(from:Binder<TyCtxt<C>,ir.PredicateKind<TyCtxt<C>>>):Predicate<C>
}
export type Predicate<C>=object&{readonly interner?:C}
export namespace ir {
    export type ClauseKind<I>={WellFormed:Term}
    export type PredicateKind<I>={Clause:ClauseKind<I>}
}
`);
  const ts=`import {ir,TyCtxt,Predicate,UpcastFrom,ty} from "./${basename(middle.file,".rs")}.wf";
export type ClauseKind<$tcx> = ir.ClauseKind<TyCtxt<$tcx>>;
export type PredicateKind<$tcx> = ir.PredicateKind<TyCtxt<$tcx>>;

export class FromClause<$tcx> implements UpcastFrom<TyCtxt<$tcx>, ClauseKind<$tcx>, Predicate<$tcx>> {
    upcast_from(from: ClauseKind<$tcx>, tcx: TyCtxt<$tcx>) {
        return tcx.mk_predicate(ty.Binder.dummy({Clause:from},from.WellFormed))
    }
}
`;
  checkSimilarity(middle.id+"::FromClause","use rustc_type_ir as ir;use crate::ty::{self,TyCtxt,UpcastFrom};"+source.join("\n"),ts);
  return {spec,cast:ctx.provide(middle,"FromClause",ts)};
}

export function layoutReports(ctx:RecordIndex,d:Directives){
  const s=ctx.scope;
  const uses=["rustc_abi::HasDataLayout","rustc_abi::TargetDataLayout","rustc_attr_ir::RustcDumpLayoutKind","rustc_attr_ir::find_attr",
    "rustc_hir::def::DefKind","rustc_hir::def_id::LocalDefId",
    ...["HasTyCtxt","HasTypingEnv","LayoutError","LayoutOfHelpers"].map(k=>"rustc_middle::ty::layout::"+k),
    "rustc_middle::ty","rustc_middle::ty::Ty","rustc_middle::ty::TyCtxt","rustc_middle::ty::Unnormalized","rustc_span::Span","rustc_span::span_bug",
    "rustc_trait_selection::error_reporting::InferCtxtErrorExt","rustc_trait_selection::infer::TyCtxtInferExt",
    "rustc_trait_selection::traits","rustc_trait_selection::traits::TraitErrors"];
  need(!d.modules.length&&d.uses.length===uses.length&&d.uses.every((u,i)=>!u.glob&&!u.vis&&!u.extern&&
    u.path.join("::")===uses[i]&&u.local===u.path.at(-1)),"layout diagnostic imports");
  const abi=definition(s,"HasDataLayout","trait","rustc_abi");
  definition(s,"TargetDataLayout","struct",abi.id);
  const layout=definition(s,"LayoutOfHelpers","trait","rustc_middle::ty::layout");
  for(const k of ["HasTyCtxt","HasTypingEnv"])definition(s,k,"trait",layout.id);
  definition(s,"LayoutError","enum",layout.id);
  definition(s,"Span","struct","rustc_span::span_encoding");
  const defs=definition(s,"DefKind","enum","rustc_hir::def");
  const ids=definition(s,"LocalDefId","struct","rustc_span::def_id");
  const ty=definition(s,"Ty","struct","rustc_middle::ty");
  const root=ty.parent?.(),q=root?.child("queries");
  const attrs=definition(s,"RustcDumpLayoutKind","enum","rustc_attr_ir::data_structures");
  const infer=definition(s,"TyCtxtInferExt","trait","rustc_infer::infer");
  const errors=definition(s,"InferCtxtErrorExt","trait","rustc_trait_selection::error_reporting");
  const context=definition(s,"traits::ObligationCtxt","struct","rustc_trait_selection::traits::engine");
  const cause=definition(s,"traits::ObligationCauseCode","enum","rustc_middle::traits");
  definition(s,"traits::WellFormedLoc","enum",cause.id);
  same(s,"TraitErrors",find(context,"TraitErrors"));
  same(s,"Unnormalized",find(context,"Unnormalized"));
  need(s.macro(["span_bug"])?.owner.id==="rustc_span::macros"&&s.prelude("format")&&s.prelude("Some"),"layout macros");
  for(const n of ["Struct","Union","Enum","TyAlias"])signature(defs,n+",");
  signature(attrs,"pub enum RustcDumpLayoutKind{Align,BackendRepr,Debug,HomogenousAggregate,LargestNiche,Size,}");
  const tags=attributePatterns(s,"find_attr",rustTokens("tcx,id,RustcDumpLayout(kinds)=>kinds"),"tcx","id","RustcDumpLayout(kinds)","kinds");
  const fields=tags.get("RustcDumpLayout")?.tuple;
  need(fields?.length===1&&fields[0].join("")==="ThinVec<RustcDumpLayoutKind>","layout attribute payload");
  signature(ty,`impl<'tcx>rustc_attr_ir::HasAttrs<'tcx,TyCtxt<'tcx>> for LocalDefId{
    fn get_attrs(self,tcx:&TyCtxt<'tcx>)->&'tcx[rustc_attr_ir::Attribute]{tcx.hir_attrs(tcx.local_def_id_to_hir_id(self))}}`);
  signature(ty,"impl<'tcx> From<Ty<'tcx>> for Term<'tcx>{fn from(ty:Ty<'tcx>)->Self{TermKind::Ty(ty).pack()}}");
  signature(ids,"pub struct LocalDefId{pub local_def_index:DefIndex,}");
  signature(ty.child("normalize_erasing_regions"),"pub fn normalize_erasing_regions<T>(self,typing_env:ty::TypingEnv<'tcx>,value:Unnormalized<'tcx,T>,)->T");
  signature(layout,"pub trait LayoutOfHelpers<'tcx>:HasDataLayout+HasTyCtxt<'tcx>+HasTypingEnv<'tcx>{");
  signature(layout,`fn handle_layout_err(&self,err:LayoutError<'tcx>,span:Span,ty:Ty<'tcx>,
    )-><Self::LayoutOfResult as MaybeResult<TyAndLayout<'tcx>>>::Error;`);
  signature(abi.child("callconv"),"pub fn homogeneous_aggregate<C>(&self,cx:&C)->Result<HomogeneousAggregate,Heterogeneous>");
  signature(q,"query hir_crate_items(_:())->&'tcx rustc_middle::hir::ModuleItems");
  signature(q,"query param_env_normalized_for_post_analysis(def_id:DefId)->ty::ParamEnv<'tcx>");
  signature(q,"query layout_of(key:ty::PseudoCanonicalInput<'tcx,Ty<'tcx>>)->Result<ty::layout::TyAndLayout<'tcx>,&'tcx ty::layout::LayoutError<'tcx>>");
  signature(infer,"fn infer_ctxt(self)->InferCtxtBuilder<'tcx>");
  signature(infer,"pub fn build_with_typing_env(mut self,typing_env:TypingEnv<'tcx>,)->(InferCtxt<'tcx>,ty::ParamEnv<'tcx>)");
  signature(errors,"fn err_ctxt(&self)->TypeErrCtxt<'_,'tcx>");
  signature(errors.child("traits"),"pub fn report_fulfillment_errors(&self,mut errors:ThinVec<FulfillmentError<'tcx>>,)->ErrorGuaranteed");
  const {spec}=engineInputs(ctx,context);
  const query=queryEnvironment(ctx,ty);
  const {spec:input,cast}=wellFormedCast(ctx);
  return ctx.provide(s,"inputs",`import * as Engine from "${spec}"
import {WellFormedCause as ObligationCauseCode,WellFormedLoc} from "${cause.id.replaceAll("::","/")}/@cause.inputs"
import {TypingEnv as QueryEnv,type ParamEnv,type PseudoCanonicalInput} from "${query}"
import {FromClause} from "${cast}"
import type {TyCtxt as Context,Term} from "${input}"
export {Unnormalized,TraitErrors} from "${spec}"
${variantTags(attrs,"RustcDumpLayoutKind")}
${variantTags(defs,"DefKind")}
export interface HasDataLayout{data_layout():TargetDataLayout}
export interface TargetDataLayout{pointer_size():object}
export interface HasTyCtxt{tcx():TyCtxt}
export interface HasTypingEnv{typing_env():ty.TypingEnv}
export interface LayoutError{to_string():string}
export interface LayoutOfHelpers extends HasDataLayout,HasTyCtxt,HasTypingEnv{
    handle_layout_err(err:LayoutError,span:Span,ty:Ty):never
}
export interface Ty {into():Term;display():string}
export type Span=bigint
export type DefId=Engine.DefId
export interface LocalDefId{readonly local_def_index:number;to_def_id():DefId}
export namespace ty {
    export const TypingEnv=QueryEnv
    export type TypingEnv=QueryEnv<unknown>
    export const ClauseKind={WellFormed(WellFormed:Term){return {WellFormed}}}
}
export const traits={
    Obligation:Engine.Obligation,ObligationCause:Engine.ObligationCause,ObligationCtxt:Engine.ObligationCtxt,
    ObligationCauseCode,WellFormedLoc
}
export interface InferCtxtErrorExt{
    err_ctxt():{report_fulfillment_errors(errors:readonly object[]):void}
}
export interface TyCtxtInferExt{
    infer_ctxt():{build_with_typing_env(env:ty.TypingEnv):{infcx:Engine.InferCtxt<unknown>&InferCtxtErrorExt,param_env:Engine.ty.ParamEnv<unknown>}}
}
export interface Debug {debug(pretty:boolean):string}
export interface TyAndLayout extends Debug{
    align:Debug;backend_repr:Debug;largest_niche:Debug;size:Debug
    homogeneous_aggregate(cx:LayoutOfHelpers):Debug
}
export const RustcDumpLayout=${[...tags.keys()].indexOf("RustcDumpLayout")}
export type Attr={tag:1|2}|{tag:0,v0:number|{tag:number}|{tag:typeof RustcDumpLayout,v0:readonly RustcDumpLayoutKind[]}}
export interface WfContext extends Context<unknown>,TyCtxtInferExt{}
export interface TyCtxt extends WfContext,HasDataLayout{
    features():{rustc_attrs():boolean}
    hir_crate_items():{definitions():readonly LocalDefId[]}
    local_def_id_to_hir_id(id:LocalDefId):object
    hir_attrs(id:object):readonly Attr[]
    def_kind(id:LocalDefId):DefKind
    param_env_normalized_for_post_analysis(id:LocalDefId):ParamEnv<unknown>
    type_of(id:LocalDefId):{instantiate_identity():{skip_norm_wip():Ty}}
    def_span(id:DefId):Span
    layout_of(q:PseudoCanonicalInput<unknown,Ty>):{ok:true,value:TyAndLayout}|{ok:false,err:LayoutError}
    dcx():{span_err(span:Span,message:string):void}
    normalize_erasing_regions(env:ty.TypingEnv,ty:Engine.Unnormalized<unknown,Ty>):Ty
}
export const Predicate=new FromClause<unknown>()
export function find_attr(tcx:TyCtxt,id:LocalDefId,tag:typeof RustcDumpLayout){
    for(const attr of tcx.hir_attrs(tcx.local_def_id_to_hir_id(id))){
        if(attr.tag===0&&typeof attr.v0!=="number"&&attr.v0.tag===tag){
            if(!("v0" in attr.v0))throw Error("missing attribute payload")
            return attr.v0.v0
        }
    }
    return null
}
export function format(msg:string,value:Debug|string,normalized_ty?:Ty){
    if(typeof value==="string"&&normalized_ty){
        const [before,after]=msg.split("{normalized_ty}")
        return before+normalized_ty.display()+after.replace("{:#?}",()=>value)
    }
    if(typeof value==="string")throw Error("expected Debug")
    return msg.replace(msg.includes("{data:?}")?"{data:?}":"{:?}",()=>value.debug(false))
}
export function span_bug(span:Span,pattern:string,ty:Ty,err:LayoutError):never{
    const [before,after]=pattern.split("{ty}")
    throw Error(before+ty.display()+after.replace("{err}",()=>err.to_string()),{cause:span})
}
`);
}

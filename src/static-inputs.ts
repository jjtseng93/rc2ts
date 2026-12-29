import {definition} from "./expansion-bridge";
import {signature,variantTags} from "./lint-handler";
import type {RecordIndex,RecordScope} from "./record-index";
import {regionFailures} from "./region-report-inputs";
import {staticDiagnostics} from "./static-diagnostics";
import {objectVisitors} from "./trait-object-visits";
import {need} from "./traversal-model";

export function staticInputs(ctx:RecordIndex,nice:RecordScope){
  const s=ctx.scope;
  const scope=nice.child("static_impl_trait");
  need(scope&&s.parent?.()===nice,"sibling trait object visitors");
  const objects=objectVisitors(ctx,scope);
  const {src,api,mod}=staticDiagnostics(ctx);
  const {origin,types}=regionFailures(ctx,nice);
  definition(s,"TypeTrace","struct",origin.id);
  signature(origin,"pub struct TypeTrace<'tcx>{pub cause:ObligationCause<'tcx>,");
  signature(origin,"Subtype(Box<TypeTrace<'tcx>>),");
  const causes=definition(s,"ObligationCauseCode","enum","rustc_middle::traits");
  signature(causes,"pub fn code(&self)->&ObligationCauseCode<'tcx>");
  signature(causes,"MatchImpl(ObligationCause<'tcx>,DefId),");
  signature(causes,"WhereClause(DefId,Span),");
  signature(causes,"WhereClauseInExpr(DefId,Span,HirId,usize),");
  const hir=definition(s,"hir::Node","enum","rustc_hir::hir");
  definition(s,"hir::ItemKind","enum",hir.id);
  definition(s,"hir::Impl","struct",hir.id);
  definition(s,"hir::Item","struct",hir.id);
  signature(hir,"Item(&'hir Item<'hir>),");
  signature(hir,"Impl(Impl<'hir>),");
  signature(hir,"pub self_ty:&'hir Ty<'hir>,");
  definition(s,"FxIndexSet","type","rustc_data_structures::fx");
  const v=definition(s,"Visitor","trait","rustc_hir::intravisit");
  const mid=definition(nice,"TyCtxt","struct","rustc_middle::ty::context").parent?.()?.parent?.();
  signature(mid?.child("hir")?.child("map"),"pub fn hir_get_if_local(self,id:DefId)->Option<Node<'tcx>>");
  signature(mid?.child("queries"),"query type_of(key:DefId)->ty::EarlyBinder<'tcx,Ty<'tcx>>");
  definition(s,"TypeVisitor","trait","rustc_type_ir::visit");
  need(s.macro(["bug"])?.owner.id==="rustc_span::macros"&&["Some","None","Option","Vec"].every(n=>s.prelude(n)),"static diagnostic inputs");
  const code=variantTags(causes,"ObligationCauseCode");
  const node=variantTags(hir,"Node"),item=variantTags(hir,"ItemKind");
  const tags=ctx.provide(hir,"node_kinds",node+"\n"+item+"\n");
  ctx.provide(s,"api",`import type {Option} from "@rc2ts/compat";
import type {Span,TyCtxt as Base,Region as Parameter,LocalDefId} from "${api}";
import type {MismatchedStaticLifetime} from "${src}";
import type {DefId,Ty} from "${objects}";
import type {TypeNode} from "${ctx.relative(v,"walk")}";
import type {Bounds} from "@rc2ts/host";
import {RegionResolutionError,SubregionOrigin} from "${types}";
import type {ErrorGuaranteed} from "${ctx.typeImport(s,["rustc_span","ErrorGuaranteed"],true)}";
export type {ErrorGuaranteed,Span,Option};
export {RegionResolutionError,SubregionOrigin};
export {debug} from "@rc2ts/host";
export type {TraitSpan} from "${objects}";
export {Some,None,bug} from "@rc2ts/compat";
export {DefIndexSet as FxIndexSet} from "@rc2ts/collections";
export * as note_and_explain from "${mod}";
export * as static_impl_trait from "${objects}";
export {MismatchedStaticLifetime,DoesNotOutliveStaticFromImpl,ImplicitStaticLifetimeSubdiag,
    type IntroducesStaticBecauseUnmetLifetimeReq,MultiSpan} from "${src}";
${code}
import * as hir from "${tags}";
export {hir};
export type Binding=Span&Bounds&{is_dummy():boolean};
type Match=ObligationCauseCode.MatchImpl;
type Where=ObligationCauseCode.WhereClause|ObligationCauseCode.WhereClauseInExpr;
export type Code=
    |{tag:Match;parent:ObligationCause;impl_def_id:DefId}
    |{tag:Where;binding_span:Binding}
    |{tag:Exclude<ObligationCauseCode,Match|Where>};
export interface ObligationCause{span:Span;code():Code}
export type Origin={tag:SubregionOrigin.Subtype;trace:{cause:ObligationCause}}|{tag:Exclude<SubregionOrigin,SubregionOrigin.Subtype>};
type Concrete=RegionResolutionError.ConcreteFailure;
export interface Region<T> extends Parameter<T>{is_static():boolean}
export type Failure<T>=
    |{tag:Concrete;origin:Origin;sub:Region<T>;sup:Region<T>}
    |{tag:Exclude<RegionResolutionError,Concrete>};
export type Node=
    |{tag:hir.Node.Item;kind:{tag:hir.ItemKind.Impl;self_ty:TypeNode}|{tag:Exclude<hir.ItemKind,hir.ItemKind.Impl>}}
    |{tag:Exclude<hir.Node,hir.Node.Item>};
export interface TyCtxt<T> extends Base<T>{
    hir_get_if_local(id:DefId):Option<Node>;
    type_of(id:DefId):{instantiate_identity():{skip_norm_wip():Ty}};
    def_span(id:LocalDefId|DefId):Span;
    dcx():{emit_err(err:MismatchedStaticLifetime):ErrorGuaranteed};
}
export interface NiceRegionError<T>{
    readonly generic_param_scope:LocalDefId;
    readonly error:Option<Failure<T>>;
    tcx():TyCtxt<T>;
}
`);
}

// Bind inline diagnostic arguments to the translated message builder.
// Delegate the interned values, parent and generics queries to TyCtxt.
import {diagnosticState} from "./diagnostic-state";
import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {regionNames} from "./region-names";
import {checkSimilarity} from "./similarity";
import {renderKeywords} from "./symbol-fragment";
import {need} from "./traversal-model";

export function explanationInputs(ctx:RecordIndex){
  const s=ctx.scope;
  const owner=definition(s,"Diag","struct","rustc_errors::diagnostic");
  definition(s,"Subdiagnostic","trait",owner.id);
  signature(owner,"pub trait Subdiagnostic{fn add_to_diag(self,diag:&mut Diag<'_>);}");
  const formatter=definition(s,"DiagMessageAddArg","trait","rustc_errors::formatting");
  need(ctx.load(formatter)?.includes("export class DiagMessageAddArgForDiagMessage "),"translated message builder");
  const messages=definition(s,"IntoDiagArg","trait","rustc_error_messages");
  definition(s,"rustc_errors::DiagArgValue","enum",messages.id);
  signature(messages,"pub enum DiagArgValue{Str(Cow<'static,str>),Number(i32),StrListSepByAnd(Vec<Cow<'static,str>>),}");
  signature(messages,"fn full_string(self)->DiagArgValue;");
  const mac=s.macro(["msg"]);
  need(mac?.owner.id==="rustc_macros"&&mac.name==="msg"&&s.macro(["bug"])?.owner.id==="rustc_span::macros","diagnostic macros");
  signature(mac.owner,"#[proc_macro] pub fn msg(input:TokenStream)->TokenStream{diagnostics::msg_macro(input)}");
  signature(mac.owner.child("diagnostics")?.child("message"),"quote!{rustc_errors::DiagMessage::Inline(std::borrow::Cow::Borrowed(#message))}");
  const sym=definition(s,"kw","mod","rustc_span::symbol");
  definition(s,"Span","struct","rustc_span::span_encoding");
  const ids=definition(s,"LocalDefId","struct","rustc_span::def_id");
  const reg=definition(s,"ty::Region","type","rustc_middle::ty::region");
  const middle=definition(s,"ty::Ty","struct","rustc_middle::ty");
  definition(s,"TyCtxt","struct",middle.id+"::context");
  signature(middle,"pub fn parent(self,id:DefId)->DefId");
  signature(middle.child("generics"),"pub fn region_param(&'tcx self,param:ty::EarlyParamRegion,tcx:TyCtxt<'tcx>,)->&'tcx GenericParamDef");
  signature(middle.parent?.()?.child("hir")?.child("map"),"pub fn hir_get_generics(self,id:LocalDefId)->Option<&'tcx Generics<'tcx>>");
  signature(middle.parent?.()?.child("queries"),"query def_span(def_id:DefId)->Span");
  need(["Option","Some","None","String"].every(n=>s.prelude(n)),"diagnostic prelude");
  const search=definition(s,"find_anon_type","fn","rustc_trait_selection::error_reporting::infer::nice_region_error::find_anon_type");
  const util=search.parent?.()?.child("util");
  need(util&&ctx.load(util)?.includes("export class NiceRegionError ")&&ctx.load(search)?.includes("export function find_anon_type<"),"translated parameter and search methods");
  const hir=definition(search,"hir::Ty","struct","rustc_hir::hir");
  signature(hir,"pub fn get_named(&self,name:Symbol)->Option<&GenericParam<'hir>>");
  const late=regionNames(ctx);
  const kw=ctx.provide(sym,"kw",renderKeywords(sym.source().tokens));
  const early="pub fn is_named(&self)->bool{self.name!=kw::UnderscoreLifetime}";
  signature(reg,early);
  const named=`export function is_named(self:Early):bool {
    return self.name!==kw.UnderscoreLifetime;
}`;
  checkSimilarity(reg.id+"::EarlyParamRegion::is_named",early,named);
  const panic="DefId::expect_local: `{self:?}` isn't local";
  const local=`pub fn expect_local(self)->LocalDefId{
    match self.as_local(){Some(local_def_id)=>local_def_id,None=>panic!(${JSON.stringify(panic)}),}
  }`;
  signature(ids,local);
  const expect=`export function expect_local(self:DefId):LocalDefId {
    let local_def_id=self.as_local();
    if(local_def_id!==None)return local_def_id;
    return panic(${JSON.stringify(panic)},self);
}`;
  checkSimilarity(ids.id+"::DefId::expect_local",local,expect);
  const {provider}=diagnosticState({...ctx,scope:owner});
  ctx.provide(s,"api",`import type * as params from "${ctx.relative(util,"api")}";
import type * as search from "${ctx.relative(search,"api")}";
import type {DefId,LocalDefId,Span,EarlyParam as Early} from "${ctx.relative(util,"api")}";
import {kw} from "${kw}";
import {type Option,type bool,panic,None} from "@rc2ts/compat";
export {kw,type LocalDefId,type Span,type Option,None};
export {Some,bug} from "@rc2ts/compat";
export {RegionKind as ty} from "${ctx.relative(util,"api")}";
export * as LateParamRegionKind from "${late}";
export {Diag} from "${provider}";
export {DiagMessageAddArgForDiagMessage as DiagMessageAddArg,DiagMessageAddArgForEagerDiagMessageBuilder as Builder,EagerDiagMessageBuilder} from "${ctx.link(formatter)}";
export type DiagArgValue=string;
export function msg(inline:string){return {inline}}
export interface Region<T> extends params.Region{to_string():string}
export interface TyCtxt<T> extends search.TyCtxt<T>{
    generics_of(scope:LocalDefId):{region_param(br:Early,tcx:TyCtxt<T>):{def_id:DefId}};
    parent(id:DefId):DefId;
    hir_get_generics(scope:LocalDefId):Option<{get_named(name:string):Option<{span:Span}>}>;
    def_span(scope:LocalDefId):Span;
    item_name(id:search.DefId):string;
}
${named}
${expect}
`);
  return ctx.link(search);
}

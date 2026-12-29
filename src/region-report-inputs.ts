// Borrow only the data that the pattern inspects. Extract all numeric enum
// tags from the resolved source declarations, including unmatched variants.
import {definition} from "./expansion-bridge";
import {indexBrand} from "./index-type";
import type {Row} from "./item-syntax";
import {signature,variantTags} from "./lint-handler";
import type {RecordIndex,RecordScope} from "./record-index";
import {need} from "./traversal-model";

export function regionFailures(ctx:RecordIndex,nice:RecordScope){
  const s=ctx.scope;
  const failure=definition(s,"RegionResolutionError","enum","rustc_infer::infer::lexical_region_resolve");
  const origin=definition(s,"SubregionOrigin","enum","rustc_infer::infer");
  need(nice.find(["RegionResolutionError"])?.owner===failure&&failure.find(["SubregionOrigin"])?.owner===origin,"region origins");
  signature(failure,"ConcreteFailure(SubregionOrigin<'tcx>,Region<'tcx>,Region<'tcx>),");
  const types=ctx.provide(failure,"kinds",variantTags(failure,"RegionResolutionError")+"\n"+variantTags(origin,"SubregionOrigin")+"\n");
  return {origin,types};
}

export function reportInputs(ctx:RecordIndex,owner:string,provider:string,derive:string,sites:Row){
  const s=ctx.scope;
  const nice=definition(s,owner,"struct","rustc_trait_selection::error_reporting::infer::nice_region_error");
  signature(nice,"error:Option<RegionResolutionError<'tcx>>,");
  signature(nice,"fn tcx(&self)->TyCtxt<'tcx>{self.cx.tcx}");
  const {origin,types}=regionFailures(ctx,nice);
  signature(origin,"RelateRegionParamBound(Span,Option<Ty<'tcx>>),");
  const region=definition(s,"Region","type","rustc_middle::ty::region");
  signature(region,"pub type Region<'tcx>=IrRegion<TyCtxt<'tcx>>;");
  signature(region.find(["IrRegion"])?.owner,"pub struct Region<I:Interner>(pub I::InternedRegionKind);");
  const kind=s.variant(["RePlaceholder"])?.owner;
  need(kind?.id==="rustc_type_ir::region_kind"&&region.find(["IrRegionKind"])?.owner===kind,"placeholder region");
  signature(kind,"RePlaceholder(PlaceholderRegion<I>),");
  const intern=definition(s,"Interned","struct","rustc_data_structures::intern");
  signature(intern,"pub struct Interned<'a,T>(pub &'a T,pub private::PrivateZst);");
  const sty=definition(s,"ty::BoundRegionKind","type","rustc_middle::ty::sty");
  signature(sty,"pub type BoundRegionKind<'tcx>=ir::BoundRegionKind<TyCtxt<'tcx>>;");
  signature(sty,"pub type BoundRegion<'tcx>=ir::BoundRegion<TyCtxt<'tcx>>;");
  const binder=definition(s,"ty::Placeholder","struct","rustc_type_ir::binder");
  signature(binder,"pub type PlaceholderRegion<I>=ty::Placeholder<I,BoundRegion<I>>;");
  signature(binder,"pub universe:UniverseIndex,pub bound:T,");
  signature(binder,"pub var:ty::BoundVar,pub kind:BoundRegionKind<I>,");
  signature(binder,"pub enum BoundRegionKind<I:Interner>{Anon,NamedForPrinting(I::Symbol),Named(I::DefId),ClosureEnv,}");
  const tcx=definition(nice,"TyCtxt","struct","rustc_middle::ty::context");
  signature(tcx,"pub fn dcx(self)->DiagCtxtHandle<'tcx>{self.sess.dcx()}");
  const ty=tcx.parent?.();
  signature(ty,"pub fn item_name(self,id:impl IntoQueryKey<DefId>)->Symbol");
  signature(ty?.parent?.()?.child("queries"),"query def_span(def_id:DefId)->Span{");
  const defs=ty?.find(["DefId"])?.owner;
  need(defs?.id==="rustc_span::def_id"&&defs.find(["DefIndex"])?.indexType&&defs.find(["CrateNum"])?.indexType,"definition indices");
  signature(defs,"pub index:DefIndex,pub krate:CrateNum,");
  signature(s.find(["Diag"])?.owner.parent?.(),"pub fn create_err(self,err:impl Diagnostic<'a>)->Diag<'a>{err.into_diag(self,Error)}");
  need(s.macro(["bug"])?.owner.id==="rustc_span::macros"&&s.prelude("Some")&&s.prelude("None")&&s.prelude("Option"),
    "region report macros and prelude");
  const tags=variantTags(kind,"RegionKind");
  ctx.provide(s,"api",`import type { Span, Symbol, Diagnostic } from "${derive}";
import type { Diag } from "${provider}";
import type { Option } from "@rc2ts/compat";
export type { Option, Span, Symbol };
export { Some, None } from "@rc2ts/compat";
export function isSome<T>(value:T|null):value is T { return value!==null; }
export namespace ty {
    export const BoundRegionKind = { Anon:0, NamedForPrinting:1, Named:2, ClosureEnv:3 } as const;
}
import {RegionResolutionError,SubregionOrigin} from "${types}";
export {RegionResolutionError,SubregionOrigin};
${tags}
export const RePlaceholder = RegionKind.RePlaceholder;
export type DefIndex = number & ${indexBrand(defs.id+"::DefIndex")};
export type CrateNum = number & ${indexBrand(defs.id+"::CrateNum")};
export interface DefId { krate:CrateNum; index:DefIndex }
type Name = {tag:typeof ty.BoundRegionKind.Named; def_id:DefId}
    | {tag:typeof ty.BoundRegionKind.NamedForPrinting; name:Symbol}
    | {tag:typeof ty.BoundRegionKind.Anon|typeof ty.BoundRegionKind.ClosureEnv; def_id:null};
type Pair = {a:Option<Span>; b:Option<Symbol>};
export function pair(a:Option<Span>,b:Option<Symbol>):Pair { return {a,b}; }
${sites.map(site=>`export function ${site}(name:Name,
    named:typeof ty.BoundRegionKind.Named,a:(def_id:DefId)=>Pair,
    anon:typeof ty.BoundRegionKind.Anon,b:()=>Pair,
    closure:typeof ty.BoundRegionKind.ClosureEnv,c:()=>Pair,
    printing:typeof ty.BoundRegionKind.NamedForPrinting,d:()=>Pair,
):Pair {
    switch(name.tag){
        case named:return a(name.def_id);
        case anon:return b();
        case closure:return c();
        case printing:return d();
    }
}`).join("\n")}
export type Region = readonly [{kind:RegionKind.RePlaceholder;bound:{kind:Name}}
    | {kind:Exclude<RegionKind,RegionKind.RePlaceholder>;bound:null}];
type Origin = {kind:SubregionOrigin.RelateRegionParamBound;span:Span}
    | {kind:Exclude<SubregionOrigin,SubregionOrigin.RelateRegionParamBound>};
export type Failure = {kind:RegionResolutionError.ConcreteFailure;origin:Origin;sub:Region;sup:Region}
    | {kind:Exclude<RegionResolutionError,RegionResolutionError.ConcreteFailure>};
interface Tcx<T> {
    item_name(id:DefId):Symbol;
    def_span(id:DefId):Span;
    dcx():{create_err(diag:Diagnostic):Diag<T>};
}
export interface ${owner}<T> { error:Option<Failure>; tcx():Tcx<T> }
`);
}

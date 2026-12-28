// Structural contracts for diagnostics issued from a TyCtxt, including
// its generated queries and the rustc_errors builder macro.
import {ensure} from "./body-inputs";
import {includes} from "./clock-inputs";
import {signature} from "./lint-handler";
import {languageTable} from "./lint-item";
import {find,same,entries} from "./query-contract";
import {decl} from "./receiver-types";
import {shape} from "./record-repetitions";
import type {RecordIndex,RecordBinding} from "./record-index";
import type {Row} from "./item-syntax";

function unit(b:RecordBinding){
  const variants=entries(b);
  ensure([...variants.values()].every(v=>!v.tuple&&!v.fields),"expected a fieldless enum");
  return [...variants.keys()];
}
export function diagnosticQueryInput(ctx:RecordIndex){
  const s=ctx.scope,header=find(s,"ImplTraitHeader"),trait=find(s,"TraitDef"),cx=find(s,"TyCtxt");
  const safety=find(s,"Safety"),polarity=find(s,"rustc_middle::ty::ImplPolarity"),app=find(s,"rustc_errors::Applicability");
  const lang=find(s,"LangItem"),err=find(s,"ErrorGuaranteed"),local=find(s,"LocalDefId"),code=find(s,"rustc_errors::ErrCode");
  const dcx=find(cx.owner,"DiagCtxtHandle"),diag=find(dcx.owner,"Diag"),pos=find(s,"rustc_span::BytePos");
  same(header.owner,"hir::Safety",safety);same(s,"rustc_hir::Safety",safety);same(trait.owner,"hir::Safety",safety);
  same(header.owner,polarity.name,polarity);same(header.owner,cx.name,cx);
  same(s,"rustc_errors::DiagCtxtHandle",dcx);same(dcx.owner,"ErrorGuaranteed",err);same(diag.owner,"Applicability",app);
  same(diag.owner,"ErrCode",code);same(s,"rustc_span::def_id::LocalDefId",local);
  signature(header.owner,"pub struct ImplTraitHeader<'tcx>{pub trait_ref:ty::EarlyBinder<'tcx,ty::TraitRef<'tcx>>,pub polarity:ImplPolarity,pub safety:hir::Safety,pub constness:hir::Constness,}");
  ensure(includes(decl(trait).row,"pub def_id:DefId,")&&includes(decl(trait).row,"pub safety:hir::Safety,"),"invalid trait declaration");
  const generics=find(header.owner,"Generics"),param=find(generics.owner,"GenericParamDef"),def=find(trait.owner,"DefId");
  same(local.owner,"DefId",def);
  ensure(includes(decl(generics).row,"pub own_params:Vec<GenericParamDef>,")&&includes(decl(param).row,"pub pure_wrt_drop:bool,"),"expected generic parameters");
  const queries=cx.owner.generatedMethod(cx.name,"generics_of"),span=cx.owner.generatedMethod(cx.name,"def_span");
  ensure(queries&&shape(queries.signature,"(self,key:maybe_into_query_key!(DefId))->&'tcx ty::Generics")&&
    span&&shape(span.signature,"(self,key:maybe_into_query_key!(DefId))->Span"),"missing generated queries");
  const middle=cx.owner.find(["crate","middle"])?.owner.child("middle")?.child("lang_items");
  ensure(middle,"missing language items");same(middle,"LangItem",lang);same(middle,"DefId",def);
  signature(middle,"pub fn is_lang_item(self,def_id:DefId,lang_item:LangItem)->bool");
  const binder=find(header.owner,"ty::EarlyBinder"),ref=find(header.owner,"ty::TraitRef"),raw=find(binder.owner,"ir::EarlyBinder");
  const norm=find(binder.owner,"ir::Unnormalized"),ir=find(ref.owner,"ir::TraitRef");
  signature(binder.owner,"pub type EarlyBinder<'tcx,T>=ir::EarlyBinder<TyCtxt<'tcx>,T>;");
  signature(ref.owner,"pub type TraitRef<'tcx>=ir::TraitRef<TyCtxt<'tcx>>;");
  signature(raw.owner,"pub fn instantiate_identity(self)->Unnormalized<I,T>");
  signature(raw.owner,"pub fn skip_binder(self)->T");
  signature(norm.owner,"pub fn skip_norm_wip(self)->T");
  signature(ir.owner,"pub fn self_ty(&self)->I::Ty");
  signature(header.owner.child("util"),"pub fn has_unsafe_fields(self)->bool");
  const ext=find(s,"rustc_middle::ty::print::PrintTraitRefExt");
  same(ext.owner,"ty::TraitRef",ref);
  signature(ext.owner,"fn print_trait_sugared(self)->TraitRefPrintSugared<'tcx>");
  signature(cx.owner,"pub fn dcx(self)->DiagCtxtHandle<'tcx>");
  signature(dcx.owner,"pub fn has_errors(&self)->Option<ErrorGuaranteed>");
  signature(dcx.owner,"pub fn struct_span_err(self,span:impl Into<MultiSpan>,msg:impl Into<DiagMessage>,)->Diag<'a>");
  signature(diag.owner,"with_fn!{with_note,pub fn note(&mut self,msg:impl Into<DiagMessage>)->&mut Self");
  signature(diag.owner,"with_fn!{with_span_suggestion_verbose,pub fn span_suggestion_verbose(&mut self,sp:Span,msg:impl Into<DiagMessage>,suggestion:impl ToString,applicability:Applicability,)->&mut Self");
  signature(diag.owner,"with_fn!{with_code,pub fn code(&mut self,code:ErrCode)->&mut Self");
  signature(diag.owner,"pub fn emit_err(mut self)->ErrorGuaranteed");
  const macro=s.macro(["struct_span_code_err"]),rule=macro?.rules[0];
  ensure(rule&&macro?.owner===diag.owner&&macro.rules.length===1&&shape(rule.pattern,"$dcx:expr,$span:expr,$code:expr,$($message:tt)*")&&
    shape(rule.expansion,"{$dcx.struct_span_err($span,format!($($message)*)).with_code($code)}"),"unverified diagnostic expansion");
  signature(pos.owner,"pub struct BytePos(pub u32);");
  signature(pos.owner,"fn add(self,rhs:$ident)->$ident{$ident(self.0+rhs.0)}");
  for(const op of ["lo(self)->BytePos","with_hi(self,hi:BytePos)->Span","shrink_to_lo(self)->Span"])signature(pos.owner,"pub fn "+op);
  signature(code.owner,'pub const ${concat(E,$num)}:$crate::ErrCode=$crate::ErrCode::from_u32($num);');
  const domains=new Map([["Safety",unit(safety)],["ImplPolarity",unit(polarity)],["Applicability",unit(app)]]);
  const union=(name:string)=>domains.get(name)!.map(v=>JSON.stringify(v)).join(" | ");
  return {domains,variant(path:Row){
    const v=s.variant(path);
    return v&&[lang,safety,polarity,app].some(b=>b.owner===v.owner&&b.name===v.name)?{type:v.name,name:v.variant}:undefined;
  },code(id:string){
    const c=s.find([id]);
    ensure(c?.kind==="const"&&c.name===id&&c.owner===code.owner&&/^E\d{4}$/.test(id),"unknown error code");
    return Number(id.slice(1));
  },publish(){
    const lang=languageTable(ctx,"LangItem","LangItem");
    const input=ctx.inputs(s,`import type { LangItem } from "${lang}";
declare const $rust: unique symbol;
type Opaque<N> = { readonly [$rust]: N };
export type ErrorGuaranteed=Opaque<"ErrorGuaranteed">;
export type DefId=Opaque<"DefId">;
export type LocalDefId=Opaque<"LocalDefId">;
export type Safety=${union("Safety")};
export type ImplPolarity=${union("ImplPolarity")};
export type Applicability=${union("Applicability")};
export interface TraitDef { def_id:DefId; safety:Safety }
export interface Ty { has_unsafe_fields():boolean; to_string():string }
export interface TraitRef { self_ty():Ty; print_trait_sugared():string }
export interface ImplTraitHeader {
    trait_ref:{instantiate_identity():{skip_norm_wip():TraitRef}; skip_binder():TraitRef};
    polarity:ImplPolarity; safety:Safety;
}
export interface Span {
    lo():number; with_hi(hi:number):Span; shrink_to_lo():Span;
}
export interface Diag {
    with_note(note:string):Diag;
    with_span_suggestion_verbose(span:Span,message:string,suggestion:string,applicability:Applicability):Diag;
    with_code(code:number):Diag;
    emit_err():ErrorGuaranteed;
}
export interface TyCtxt {
    generics_of(id:LocalDefId):{own_params:readonly {pure_wrt_drop:boolean}[]};
    is_lang_item(id:DefId,item:LangItem):boolean;
    def_span(id:LocalDefId):Span;
    dcx():{has_errors():ErrorGuaranteed|null; struct_span_err(span:Span,message:string):Diag};
}
`);
    return {lang,input};
  }};
}

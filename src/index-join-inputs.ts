// Typed inputs to a cross-crate index join. Diagnostics carry the complete
// source template (including labels, help and the conditional plural note).
// The caller's diagnostic context owns formatting and emission.
import {read} from "./choice-head";
import {binding} from "./flow-bindings";
import {signature} from "./lint-handler";
import {find,same} from "./query-contract";
import {decl} from "./receiver-types";
import {stringToken} from "./record-code";
import type {RecordIndex,RecordScope} from "./record-index";
import {need} from "./traversal-model";
import type {Directives} from "./use";

function template(s:RecordScope,name:string,fields:string){
  const b=binding(s,name,"struct"),d=decl(b);
  need(d.attrs.length===2&&d.attrs[0].join("")==="derive(Diagnostic)","expected diagnostic derive");
  const attrs=read(d.attrs[1],"diag(@@diag)");
  const messages=read(d.row.slice(d.start),"struct "+name+"{"+fields+"}",attrs);
  return "{ "+Object.entries(messages).map(([field,[literal]])=>{
    const value=stringToken(literal);
    need(value!==undefined,"expected diagnostic text");
    return "readonly "+field+": "+JSON.stringify(value);
  }).join("; ")+" }";
}

export function indexJoinInputs(ctx:RecordIndex,d:Directives){
  const s=ctx.scope;
  const names=new Set(["iter","EiiDecl","EiiImpl","FxIndexMap","CrateNum","DefId","LOCAL_CRATE",
    "DuplicateEiiImpls","TyCtxt","CrateType","EiiWithoutImpl"]);
  for(const u of d.uses){
    need(!u.vis&&!u.glob&&!u.extern&&u.local===u.path.at(-1)&&names.delete(u.local),"index join imports");
    if(u.local==="iter")need(u.path.join("::")==="std::iter"&&s.find(["iter"])?.external==="core::iter","iter");
    else same(s,u.path.join("::"),find(s,u.local));
  }
  need(!names.size&&!d.modules.length&&["Default","Vec","Some","None","format","matches"].every(x=>s.prelude(x))&&
    s.macro(["tracing","debug"])?.owner.registry?.startsWith("tracing-"),"index join prelude");
  const cx=binding(s,"TyCtxt","struct").owner,root=cx.parent?.()?.parent?.(),q=root?.child("queries");
  need(q,"query declarations");
  for(const name of ["CrateNum","DefId","EiiDecl","EiiImpl","FxIndexMap"])same(q,name,binding(s,name));
  same(cx,"CrateType",binding(s,"CrateType","enum"));
  const kind=find(s,"CrateType");
  need(ctx.recordExport?.(kind.owner,kind.name,"export enum CrateType {"),"translated crate types");
  signature(kind.owner,"Rlib,");
  signature(cx,"pub fn crate_types(self)->&'tcx[CrateType]{");
  signature(cx,"pub fn dcx(self)->DiagCtxtHandle<'tcx>{");
  signature(q,"query crates(_:())->&'tcx [CrateNum]{");
  signature(q,"query crate_name(_:CrateNum)->Symbol{");
  signature(q,"query def_kind(def_id:DefId)->DefKind{");
  signature(q,"query def_span(def_id:DefId)->Span{");
  signature(q,"query def_ident_span(def_id:DefId)->Option<Span>{");
  signature(q,"query externally_implementable_items(cnum:CrateNum)->&'tcx FxIndexMap<DefId,(EiiDecl,FxIndexMap<DefId,EiiImpl>)>{");
  signature(binding(q,"DefKind").owner,"pub fn descr(self,def_id:DefId)->&'static str{");
  const diag=find(cx,"DiagCtxtHandle").owner;
  signature(diag,"pub fn emit_err(self,err:impl Diagnostic<'a>)->ErrorGuaranteed{");
  signature(diag,"pub fn span_delayed_bug(self,sp:impl Into<MultiSpan>,msg:impl Into<Cow<'static,str>>,)->ErrorGuaranteed{");
  const ids=find(s,"DefId").owner;
  same(ids,"LOCAL_CRATE",find(s,"LOCAL_CRATE"));
  signature(ids,"pub const LOCAL_CRATE:CrateNum=CrateNum::ZERO;");
  signature(ids,"pub struct DefId{pub index:DefIndex,pub krate:CrateNum,}");
  signature(ids,"pub fn is_local(self)->bool{self.krate==LOCAL_CRATE}");
  signature(ids,"pub fn as_local(self)->Option<LocalDefId>{self.is_local().then(||LocalDefId{local_def_index:self.index})}");
  signature(find(s,"FxIndexMap").owner,"pub type FxIndexMap<K,V>=indexmap::IndexMap<K,V,FxBuildHasher>;");
  signature(find(s,"EiiDecl").owner,"pub struct EiiDecl{pub foreign_item:DefId,pub impl_unsafe:bool,pub name:Ident,}");
  signature(find(s,"EiiImpl").owner,"pub struct EiiImpl{pub resolution:EiiImplResolution,pub impl_unsafe_span:Option<Span>,pub span:Span,pub inner_span:Span,pub is_default:bool,}");
  const duplicate=template(s,"DuplicateEiiImpls",`
    pub name:Symbol,
    #[primary_span]#[label(@@first_span)]pub first_span:Span,pub first_crate:Symbol,
    #[label(@@second_span)]pub second_span:Span,pub second_crate:Symbol,
    #[note(@@additional_crates)]pub additional_crates:Option<()>,
    pub num_additional_crates:usize,pub additional_crate_names:String,
    #[help(@@help)]pub help:(),`);
  const absent=template(s,"EiiWithoutImpl",`
    #[primary_span]#[label(@@span)]pub span:Span,pub name:Symbol,pub kind:&'static str,
    pub current_crate_name:Symbol,pub decl_crate_name:Symbol,#[help(@@help)]pub help:(),`);
  const type=ctx.typeImport(s,["CrateType"]);
  const spec=ctx.inputs(s,`import type { CopySlice, DefId } from "@rc2ts/collections";
import type { IdIndexMap, Pair } from "@rc2ts/host";
import type { CrateType } from ${JSON.stringify(type)};
export type { DefId };
export type CrateNum = number;
type Span = { readonly lo: number; readonly hi: number };
export interface EiiDecl {
    readonly name: { readonly name: string; readonly span: Span };
    readonly foreign_item: DefId;
}
export interface EiiImpl { readonly is_default: boolean }
type Duplicate = ${duplicate};
type Absent = ${absent};
export type Diagnostic = { name: string; help: undefined } & (
    { template: Duplicate; first_span: Span; second_span: Span; first_crate: string; second_crate: string;
      additional_crates: undefined | null; num_additional_crates: number; additional_crate_names: string }
    | { template: Absent; current_crate_name: string; decl_crate_name: string; kind: string; span: Span }
);
export interface TyCtxt<L> {
    readonly diagnostics: { readonly DuplicateEiiImpls: Duplicate; readonly EiiWithoutImpl: Absent };
    crate_types(): readonly CrateType[];
    crates(): CopySlice<CrateNum>;
    externally_implementable_items(cnum: CrateNum): Pick<IdIndexMap<DefId, Pair<EiiDecl, Pick<IdIndexMap<DefId, EiiImpl>, "into_iter">>>, "iter">;
    crate_name(cnum: CrateNum): string;
    def_span(id: DefId): Span;
    def_ident_span(id: DefId): { unwrap(): Span };
    def_kind(id: DefId): { descr(id: DefId): string };
    defId(id: DefId): DefId & { as_local(): { readonly local_def_index: number } | null };
    dcx(): {
        emit_err(error: Diagnostic): void;
        span_delayed_bug(span: Span, message: string): void;
    };
}
`);
  return {spec,type};
}

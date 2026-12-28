// Resolve a crate-level entry query against the translated AST classifier,
// diagnostics builder, crate types and SIGPIPE constants. Keep the function
// and module named sigpipe in their original (separate) Rust namespaces.
import {inside,read,type Captures} from "./choice-head";
import {binding} from "./flow-bindings";
import {listedPatterns,unitAttribute} from "./lint-find";
import {signature} from "./lint-handler";
import {find,same} from "./query-contract";
import {decl} from "./receiver-types";
import {stringToken} from "./record-code";
import {variants} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import type {Directives} from "./use";

function verify(ctx:RecordIndex,d:Directives,a:Captures){
  const s=ctx.scope;
  const names=new Set(["EntryPointType","find_attr","CRATE_DEF_ID","DefId","LOCAL_CRATE","LocalDefId",
    "ItemId","Node","Providers","TyCtxt","EntryFnType","sigpipe","RemapPathScopeComponents","Span","CrateType",
    "ExternMain","MultipleRustcMain","NoMainErr","codes"]);
  for(const u of d.uses){
    need(!u.vis&&!u.extern,"entry query use");
    const p=u.path.join("::");
    if(u.glob){
      need(p==="rustc_errors::codes"&&names.delete("codes"),"error codes");
      continue;
    }
    need(u.local===u.path.at(-1)&&names.delete(u.local),"entry query imports");
    if(u.local==="sigpipe")need(p==="rustc_session::config::sigpipe","sigpipe module");
    else if(u.local==="find_attr")need(s.macro(u.path)?.owner===s.macro(["find_attr"])?.owner,"attribute macro");
    else same(s,p,find(s,u.local));
  }
  need(!names.size&&!d.modules.length&&["Option","Some","None","Default","Vec","matches"].every(x=>s.prelude(x)),"entry query imports");
  const ast=binding(s,"EntryPointType","enum").owner,pipes=find(s,"sigpipe::DEFAULT").owner;
  same(s,"rustc_ast::entry::EntryPointType",find(s,"EntryPointType"));
  signature(ast,"pub fn entry_point_type(has_rustc_main:bool,at_root:bool,name:Option<Symbol>,)->EntryPointType{");
  need(ctx.recordExport?.(ast,"entry_point_type","export function entry_point_type(")&&
    ctx.recordExport(ast,"EntryPointType","export enum EntryPointType {"),"AST entry classifier");
  for(const id of ["DEFAULT","INHERIT","SIG_DFL","SIG_IGN"]){
    same(s,"sigpipe::"+id,find(s,"rustc_session::config::sigpipe::"+id));
    need(ctx.recordExport?.(pipes,id,"export const "+id+": u8 = "),"SIGPIPE constant "+id);
  }
  const ids=find(s,"DefId").owner,hir=find(s,"ItemId").owner,owner=find(hir,"OwnerId").owner;
  for(const id of ["CRATE_DEF_ID","LOCAL_CRATE","LocalDefId"])same(ids,id,find(s,id));
  signature(ids,"pub const LOCAL_CRATE:CrateNum=CrateNum::ZERO;");
  signature(ids,"pub const CRATE_DEF_ID:LocalDefId=LocalDefId{local_def_index:CRATE_DEF_INDEX};");
  signature(ids,"const CRATE_DEF_INDEX=0;");
  signature(ids,"pub struct LocalDefId{pub local_def_index:DefIndex,}");
  signature(ids,"pub fn to_def_id(self)->DefId{DefId{krate:LOCAL_CRATE,index:self.local_def_index}}");
  signature(ids,"pub fn as_local(self)->Option<LocalDefId>{self.is_local().then(||LocalDefId{local_def_index:self.index})}");
  signature(hir,"pub struct ItemId{pub owner_id:OwnerId,}");
  signature(hir,"pub fn hir_id(&self)->HirId{HirId::make_owner(self.owner_id.def_id)}");
  signature(owner,"pub struct OwnerId{pub def_id:LocalDefId,}");
  signature(owner,"pub fn to_def_id(self)->DefId{self.def_id.to_def_id()}");
  signature(owner,"pub const CRATE_OWNER_ID:OwnerId=OwnerId{def_id:CRATE_DEF_ID};");
  const node=decl(binding(s,"Node","enum"));
  const nodeKinds=variants(node.row.slice(node.row.indexOf("{")+1,-1));
  need(nodeKinds.get("ForeignItem")?.tuple?.length===1,"HIR foreign item");
  signature(find(s,"EntryFnType").owner,"pub enum EntryFnType{Main{sigpipe:u8,},}");
  const q=binding(s,"Providers","struct").owner,cx=binding(s,"TyCtxt","struct").owner;
  const ty=cx.parent?.(),map=q.parent?.()?.child("hir")?.child("map");
  same(cx,"CrateType",binding(s,"CrateType","enum"));
  const kind=find(s,"CrateType");
  need(ctx.recordExport?.(kind.owner,kind.name,"export enum CrateType {"),"translated crate types");
  signature(kind.owner,"Executable,");
  signature(cx,"pub fn crate_types(self)->&'tcx[CrateType]{");
  signature(cx,"pub fn dcx(self)->DiagCtxtHandle<'tcx>{");
  signature(ty,"pub fn opt_local_parent(self,id:LocalDefId)->Option<LocalDefId>{");
  signature(ty,"pub fn opt_item_name(self,def_id:impl IntoQueryKey<DefId>)->Option<Symbol>{");
  signature(q,"query "+a.entry[0]+"(_:())->Option<(DefId,EntryFnType)>{");
  signature(q,"query crate_name(_:CrateNum)->Symbol{");
  signature(q,"query def_span(def_id:DefId)->Span{");
  signature(q,"query resolutions(_:())->&'tcx ResolverGlobalCtxt{");
  signature(find(q,"ResolverGlobalCtxt").owner,"pub main_def:Option<MainDefinition>,");
  signature(find(q,"ResolverGlobalCtxt").owner,"pub fn opt_fn_def_id(self)->Option<DefId>{");
  signature(map,"pub fn hir_free_items(self)->impl Iterator<Item=ItemId>{");
  signature(map,"pub fn hir_krate_attrs(self)->&'tcx [Attribute]{");
  signature(map,"pub fn hir_attrs(self,id:HirId)->&'tcx [Attribute]{");
  signature(map,"pub fn hir_node_by_def_id(self,id:LocalDefId)->Node<'tcx>{");
  signature(find(cx,"DiagCtxtHandle").owner,"pub fn emit_err(self,err:impl Diagnostic<'a>)->ErrorGuaranteed{");
  const session=find(cx,"Session").owner,span=find(s,"RemapPathScopeComponents").owner;
  signature(session,"pub fn local_crate_source_file(&self)->Option<RealFileName>{");
  signature(session,"pub fn teach(&self,code:ErrCode)->bool{");
  signature(session,"pub fn source_map(&self)->&SourceMap{");
  signature(session.parent?.()?.child("options"),"on_broken_pipe:OnBrokenPipe=(OnBrokenPipe::Default,parse_on_broken_pipe,[TRACKED],");
  signature(find(session,"SourceMap").owner,"pub fn lookup_line(&self,pos:BytePos)->Result<SourceFileAndLine,Arc<SourceFile>>{");
  signature(span,"pub fn hi(self)->BytePos{");
  signature(span,"pub fn path(&self,scope:RemapPathScopeComponents)->&Path{");
  need(span.macro(["bitflags","bitflags"])?.owner.registry==="bitflags-2.13.2","path flags");
  signature(span,"bitflags::bitflags!{#[derive(Debug,Eq,PartialEq,Clone,Copy,Ord,PartialOrd,Hash)]pub struct RemapPathScopeComponents:u8{const MACRO=1<<0;const DIAGNOSTICS=1<<1;");
  return {ast,pipes,nodeKinds};
}
function messages(s:RecordScope){
  const err=binding(s,"MultipleRustcMain","struct"),other=binding(s,"ExternMain","struct");
  const d=decl(err),o=decl(other);
  need(d.attrs.length===2&&o.attrs.length===2&&d.attrs[0].join("")==="derive(Diagnostic)"&&o.attrs[0].join("")==="derive(Diagnostic)","entry diagnostics");
  const multiple=read(d.attrs[1],"diag(@@diag,code=E0137)");
  const labels=read(d.row.slice(d.start),`struct MultipleRustcMain{
    #[primary_span]pub span:Span,#[label(@@first)]pub first:Span,#[label(@@additional)]pub additional:Span,}`,multiple);
  const external=read(o.attrs[1],"diag(@@diag)");
  read(o.row.slice(o.start),"struct ExternMain{#[primary_span]pub span:Span,}");
  function emit(args:Captures){
    return Object.entries(args).map(([name,[literal]])=>{
      const text=stringToken(literal);need(text&&!/[{}]/.test(text),"entry diagnostic");
      return "readonly "+name+": "+JSON.stringify(text);
    }).join("; ");
  }
  return {multiple:emit(labels),external:emit(external)};
}

export function entryQueryInputs(ctx:RecordIndex,d:Directives,a:Captures){
  const {ast,pipes,nodeKinds}=verify(ctx,d,a),s=ctx.scope;
  const crate=inside(a.noMain,"("),list=inside(a.rustcMain,"(");
  read(crate,"@cx,crate,NoMain",a);
  read(list,"@attrs,RustcMain",a);
  const noMain=unitAttribute(s,"find_attr",crate,a.cx[0],"crate","NoMain");
  const cases=listedPatterns(s,"find_attr",list,a.attrs[0],"RustcMain","()"),v=cases.get("RustcMain");
  need(v&&!v.tuple&&!v.fields&&!s.find(["RustcMain"]),"unit item attribute");
  const rustcMain=[...cases.keys()].indexOf("RustcMain");
  const pipe=find(s,"rustc_target::spec::OnBrokenPipe"),item=decl(pipe);
  const source=item.row.join(" ");
  read(item.row.slice(item.start),"enum OnBrokenPipe{Default,Kill,Error,Inherit,}");
  const names=[...variants(item.row.slice(item.start+3,-1)).keys()];
  const text="export enum "+pipe.name+" { "+names.join(", ")+", }\n";
  checkSimilarity(pipe.owner.id+"::OnBrokenPipe",source,text);
  const policy=ctx.provide(pipe.owner,pipe.name,text);
  const diag=find(s,"NoMainErr").owner;
  const code=binding(s,"E0601","const");
  need(code.owner.id==="rustc_errors::codes"&&ctx.recordExport?.(diag,"NoMainErr","export class NoMainErr {")&&
    ctx.load(diag)?.includes("diag.code(E0601);"),"translated missing-entry diagnostic");
  same(diag,"E0601",code);
  same(diag,"E0137",binding(s,"E0137","const"));
  // Shorthand fields must still match the target record, including order.
  signature(diag,`pub(crate) struct NoMainErr {
    pub ${a.span[0]}:Span,pub crate_name:Symbol,pub ${a.hasFile[0]}:bool,pub ${a.file[0]}:PathBuf,
    pub ${a.empty[0]}:bool,pub ${a.others[0]}:Vec<Span>,pub ${a.candidate[0]}:Option<MainDefinition>,pub ${a.teach[0]}:bool,
  }`);
  const {multiple,external}=messages(s),errors=ctx.relative(diag),constants=ctx.relative(diag,"imports");
  const types=ctx.typeImport(s,["CrateType"]);
  const spec=ctx.inputs(s,`import type { NoMainErr, ExternMain, MultipleRustcMain } from "${errors}";
import type { E0601 } from "${constants}";
import type { OnBrokenPipe } from "${policy}";
import type { CrateType } from "${types}";
import type { HirId } from "@rc2ts/collections";
import type { has_list_attr, u8 } from "@rc2ts/compat";
type Args = ConstructorParameters<typeof NoMainErr>;
type AttributeList = Parameters<typeof has_list_attr>[0];
type PathBuf = Args[3];
type MainDef = NonNullable<Args[6]>;
export type Span = Args[0] & { hi(): number };
export type DefId = NonNullable<ReturnType<MainDef["opt_fn_def_id"]>> & { as_local(): LocalDefId | null };
export interface LocalDefId { readonly local_def_index: number; to_def_id(): DefId }
type Owner = { readonly def_id: LocalDefId; to_def_id(): DefId };
export interface ItemId { readonly owner_id: Owner; hir_id(): HirId }
type MainDefinition = { opt_fn_def_id(): DefId | null } & MainDef;
export type EntryFnType = { tag: "Main"; sigpipe: u8 };
type Multiple = { ${multiple}; readonly code: 137 };
type External = { ${external} };
export type Diagnostic = NoMainErr | (MultipleRustcMain & { template: Multiple }) | (ExternMain & { template: External });
interface Session {
    readonly opts: { unstable_opts: { on_broken_pipe: OnBrokenPipe } };
    local_crate_source_file(): { path(scope: number): { to_path_buf(): PathBuf } } | null;
    teach(code: typeof E0601): boolean;
    source_map(): { lookup_line(pos: number): { is_err(): boolean } };
}
type Node = { readonly tag: ${[...nodeKinds.keys()].map(name=>JSON.stringify(name)).join(" | ")} };
export interface TyCtxt<L> {
    readonly sess: Session;
    readonly diagnostics: { readonly MultipleRustcMain: Multiple; readonly ExternMain: External };
    crate_types(): readonly CrateType[];
    hir_krate_attrs(): AttributeList;
    hir_free_items(): Iterable<ItemId>;
    opt_local_parent(id: LocalDefId): LocalDefId | null;
    hir_attrs(id: HirId): AttributeList;
    opt_item_name(id: DefId): string | null;
    def_span(id: Owner | DefId | { readonly local_def_index: number }): Span;
    dcx(): { emit_err(error: Diagnostic): void };
    resolutions(): { readonly main_def: MainDefinition | null };
    hir_node_by_def_id(id: LocalDefId): Node;
    pathBuf(path: string): PathBuf;
    crate_name(krate: number): string;
}
export interface Providers { ${a.entry[0]}(tcx: TyCtxt<unknown>): [DefId, EntryFnType] | null }
`);
  return {entry:ctx.link(ast),pipe:ctx.link(pipes),types,errors,constants,policy,spec,noMain,rustcMain};
}

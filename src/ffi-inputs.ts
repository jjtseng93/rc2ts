import {read,type Captures} from "./choice-head";
import {signature} from "./lint-handler";
import {verifyEvent} from "./linked-schema";
import {find,same} from "./query-contract";
import {decl} from "./receiver-types";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {need} from "./traversal-model";
import {unwindPolicy} from "./unwind-policy";
import type {Directives} from "./use";
import {enumChoices} from "./walk-types";

// Verify the selected diagnostic, label and all interpolation branches.
// The caller still chooses the lint level and renders the original span.
function diagnostic(s:RecordScope,name:string,flag?:string){
  const item=find(s,"diagnostics::"+typeName(name)),d=decl(item);
  same(item.owner,"Span",find(s,"rustc_span::Span"));
  need(d.vis==="crate"&&item.name===name,"diagnostic visibility");
  const a=read(d.row,`
    #[derive(Diagnostic)] #[diag(@@message)]
    pub(crate) struct ${name} {
      #[label(@@label)] pub span:Span,
      ${flag?"pub "+flag+":bool,":""}
    }`);
  const text=(token:string)=>{
    const value=stringToken(token);
    need(value,"missing diagnostic");
    if(!flag){
      need(!/[{}]/.test(value),"missing diagnostic value");
      return JSON.stringify(value);
    }
    const m=/^([^{}]*)\{\$(\w+)\s*->\s*\[true\]\s*([^{}\[\]]+)\*\[false\]\s*([^{}\[\]]+)\}([^{}]*)$/u.exec(value);
    need(m&&m[2]===flag,"boolean diagnostic label");
    return "fields."+flag+"?"+JSON.stringify(m[1]+m[3].trim()+m[5])+":"+JSON.stringify(m[1]+m[4].trim()+m[5]);
  };
  const fields=flag?";"+flag+":boolean":"";
  return `    ${name}(fields:{span:bigint${fields}}){
        return {tag:"${name}" as const,span:fields.span,${flag?flag+":fields."+flag+",":""}
            message:${text(a.message[0])},
            label:${text(a.label[0])}};
    },`;
}

export function ffiInputs(ctx:RecordIndex,d:Directives,a:Captures){
  const s=ctx.scope,key=a.FFI_UNWIND_CALLS[0],names=new Set(["rustc_abi::ExternAbi","rustc_ast::InlineAsmOptions",
    "rustc_hir::def_id::LOCAL_CRATE","rustc_hir::def_id::LocalDefId","rustc_lint_defs::builtin::"+key,
    "rustc_middle::mir","rustc_middle::query::LocalCrate","rustc_middle::query::Providers",
    "rustc_middle::ty","rustc_middle::ty::TyCtxt","rustc_middle::ty::layout","rustc_span::bug",
    "rustc_span::span_bug","rustc_target::spec::PanicStrategy","tracing::debug","crate::diagnostics"]);
  for(const u of d.uses){
    const path=u.path.join("::");
    need(!u.vis&&!u.extern&&u.glob===(path==="rustc_middle::mir")&&names.delete(path)&&
      (u.glob||u.local===u.path.at(-1)),"foreign call imports "+path);
  }
  need(!names.size&&!d.modules.length&&["Some","None","Option"].every(x=>s.prelude(x)),"query imports");
  verifyEvent(s,"debug",a.log);
  const lint=find(s,key);
  need(lint.owner.id==="rustc_lint_defs::builtin"&&ctx.recordExport?.(lint.owner,key,"export const "+key+" = new Lint("),"builtin lint");
  const local=find(s,"LocalCrate").owner,queries=find(s,"Providers").owner,ty=find(s,"TyCtxt").owner;
  need(queries===ty.parent?.()?.parent?.()?.child("queries"),"query providers");
  signature(local,"impl QueryKey for CrateNum{type Cache<V>=VecCache<Self,V,DepNodeIndex>;type LocalQueryKey=LocalCrate;");
  signature(local,"pub struct LocalCrate;");
  const def=find(s,"LocalDefId").owner;
  same(def,"LOCAL_CRATE",find(s,"LOCAL_CRATE"));
  signature(def,"pub const LOCAL_CRATE:CrateNum=CrateNum::ZERO;");
  signature(def,"pub fn to_def_id(self)->DefId{DefId{krate:LOCAL_CRATE,index:self.local_def_index}}");
  signature(queries,"query is_panic_runtime(_:CrateNum)->bool");
  signature(queries,"query type_of(key:DefId)->ty::EarlyBinder<'tcx,Ty<'tcx>>");
  signature(queries,"query def_kind(def_id:DefId)->DefKind");
  signature(queries,"query def_span(def_id:DefId)->Span");
  signature(queries,"query has_ffi_unwind_calls(key:LocalDefId)->bool");
  signature(queries,"query required_panic_strategy(_:CrateNum)->Option<PanicStrategy>");
  signature(queries,"query mir_built(key:LocalDefId)->&'tcx Steal<mir::Body<'tcx>>");
  signature(find(queries,"Steal").owner,"pub fn borrow(&self)->MappedReadGuard<'_,T>");
  signature(ty,"pub fn is_intrinsic_that_must_be_overridden(self,def_id:impl IntoQueryKey<DefId>)->bool");
  signature(ty,"pub fn emit_node_span_lint(self,lint:&'static Lint,hir_id:HirId,span:impl Into<MultiSpan>,decorator:impl for<'a> Diagnostic<'a>,)");
  const hir=queries.parent?.()?.child("hir");
  signature(hir,"pub fn is_foreign_item(self,def_id:impl Into<DefId>)->bool");
  signature(hir?.child("map"),"pub fn hir_body_owners(self)->impl Iterator<Item=LocalDefId>");
  signature(find(ty,"Session").owner,"pub fn panic_strategy(&self)->PanicStrategy");
  signature(find(s,"rustc_hir::def::DefKind").owner,"pub fn is_fn_like(self)->bool");
  signature(ty.parent?.()?.child("sty"),"pub fn fn_sig_abi(self,tcx:TyCtxt<'tcx>)->ExternAbi");
  signature(find(s,"ExternAbi").owner,"pub fn is_rustic_abi(self)->bool");
  const mir=find(s,"Body").owner,arms=enumChoices(find(s,"TerminatorKind"));
  signature(mir.child("statement"),"pub fn ty<D>(&self,local_decls:&D,tcx:TyCtxt<'tcx>)->Ty<'tcx>");
  signature(mir,"pub fn as_ref(&self)->ClearCrossCrate<&T>");
  signature(mir,"pub fn unwrap_crate_local(self)->T");
  signature(mir,"pub local_data:ClearCrossCrate<SourceScopeLocalData>,");
  signature(mir,"pub struct SourceScopeLocalData{pub lint_root:HirId,}");
  need(arms.get("Call")?.fields?.has("func")&&arms.get("InlineAsm")?.fields?.get("options")?.type.join("")==="InlineAsmOptions","terminator kinds");
  const asm=find(s,"InlineAsmOptions");
  signature(asm.owner,"pub struct InlineAsmOptions(u16);");
  signature(asm.owner,"const MAY_UNWIND=1<<8;");
  const bug=s.macro(["span_bug"])?.owner;
  signature(bug,`pub macro span_bug($span:expr,$($arg:tt)+){
    $crate::macros::bug_impl(Some($span),std::format_args!($($arg)+),Location::caller())}`);
  signature(s.macro(["bug"])?.owner,`($($arg:tt)+)=>($crate::macros::bug_impl(None,std::format_args!($($arg)+),Location::caller()))`);
  const policy=unwindPolicy(ctx),hirId=ctx.typeImport(s,["rustc_hir","HirId"],true);
  const other=[...arms.keys()].filter(tag=>tag!=="Call"&&tag!=="InlineAsm").map(tag=>JSON.stringify(tag)).join("|");
  ctx.provide(s,"api",`import * as layout from "${policy.spec}";
import {ExternAbi as Abi,PanicStrategy,type TyCtxt as Policy,type DefId} from "${policy.api}";
import type {HirId} from "${hirId}";
import {${key}} from "${ctx.link(lint.owner)}";
export {layout,PanicStrategy,${key}};
export {debug} from "@rc2ts/host";
export {Option,Some,None} from "@rc2ts/compat";
export const LOCAL_CRATE=0;
export type LocalCrate={readonly tag:"LocalCrate"};
export interface LocalDefId{to_def_id():DefId}
function unit(tag:"Rust"|"RustCall"){
    for(const value of Abi.ALL_VARIANTS)if(value.row[0]===tag)return value;
    throw Error("unknown ABI "+tag);
}
export const ExternAbi={Rust:unit("Rust"),RustCall:unit("RustCall")};
export const InlineAsmOptions={MAY_UNWIND:1<<8};
export const TerminatorKind={Call:"Call",InlineAsm:"InlineAsm"} as const;
export const ty={FnDef:"FnDef",Closure:"Closure",CoroutineClosure:"CoroutineClosure",Coroutine:"Coroutine",Error:"Error"} as const;
export function span_bug(span:bigint,fmt:string,detail:string):never{
    throw new Error(fmt.replace("{:?}",()=>detail),{cause:span});
}
export function bug(fmt:string,detail:string):never{
    throw new Error(fmt.replace("{:?}",()=>detail));
}
export const diagnostics={
${diagnostic(s,a.AsmUnwindCall[0])}
${diagnostic(s,a.FfiUnwindCall[0],a.foreign[0])}
};
export type Diagnostic=ReturnType<typeof diagnostics[keyof typeof diagnostics]>;
type Kind={tag:"FnDef";def_id:DefId}|{tag:"Closure"|"FnPtr"|"CoroutineClosure"|"Coroutine"|"Error"|"Other"};
interface Ty{
    kind():Kind;
    debug():string;
    fn_sig_abi(tcx:TyCtxt):Abi&{is_rustic_abi():boolean};
}
type Edge={tag:"Call";func:{ty(body:Guard,tcx:TyCtxt):Ty}}|
    {tag:"InlineAsm";options:{contains(flag:number):boolean}}|{tag:${other}};
interface Block{
    is_cleanup:boolean;
    terminator:{kind:Edge;source_info:{scope:number;span:bigint}};
}
interface Guard extends Disposable{
    basic_blocks:{iter():Iterable<Block>};
    source_scopes:{at(i:number):{local_data:{as_ref():{unwrap_crate_local():{lint_root:HirId}}}}};
}
export interface TyCtxt extends Policy{
    def_kind(id:DefId):{is_fn_like():boolean};
    def_span(id:DefId):bigint;
    type_of(id:DefId):{skip_binder():Ty};
    is_intrinsic_that_must_be_overridden(id:DefId):boolean;
    mir_built(id:LocalDefId):{borrow():Guard};
    emit_node_span_lint(key:typeof ${key},root:HirId,span:bigint,diag:Diagnostic):void;
    is_panic_runtime(crate:number):boolean;
    hir_body_owners():Iterable<LocalDefId>;
    has_ffi_unwind_calls(id:LocalDefId):boolean;
}
export interface Providers{
    has_ffi_unwind_calls(tcx:TyCtxt,id:LocalDefId):boolean;
    required_panic_strategy(tcx:TyCtxt,key:LocalCrate):PanicStrategy|null;
}
`);
  return ctx.relative(s,"api");
}

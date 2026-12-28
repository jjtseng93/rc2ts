// The two debug modules share a C API and a mutually recursive Rust call
// boundary. Only emit the borrowed fields that the wrappers actually read.
import {find,same} from "./query-contract";
import {definition} from "./expansion-bridge";
import {signature,variantTags} from "./lint-handler";
import {ensure} from "./body-inputs";
import type {RecordIndex,RecordScope} from "./record-index";
import {traceOperation} from "./flow-bindings";
import {rustTokens} from "./rust";
import {writeNames} from "./debug-name-writer";
const q=JSON.stringify;

export function debugInputs(ctx:RecordIndex,utils:RecordScope,ns:RecordScope) {
  const parent=utils.parent?.();
  ensure(parent&&parent===ns.parent?.()&&!ns.directory()&&!utils.directory(),"expected sibling debug modules");
  const handle=utils.find(["DIBuilder"]),abi=handle?.owner;
  ensure(handle?.name==="DIBuilder"&&handle.kind==="struct"&&abi?.id==="rustc_codegen_llvm::llvm::ffi::debuginfo","expected opaque DIBuilder");
  const alias=definition(utils,"CodegenCx","type","rustc_codegen_llvm::context");
  const builder=definition(parent,"DIBuilderBox","struct",parent.id+"::di_builder");
  const names=definition(ns,"type_names::push_item_name","fn","rustc_codegen_ssa::debuginfo::type_names");
  const ty=definition(utils,"Ty","struct","rustc_middle::ty");
  const sty=definition(utils,"ty::TyKind","type",ty.id+"::sty");
  const kind=definition(sty,"ir::TyKind","enum","rustc_type_ir::ty_kind");
  const environment=definition(utils,"ty::TyCtxt","struct",ty.id+"::context");
  const layout=definition(utils,"LayoutOf","trait",ty.id+"::layout");
  definition(utils,"HasTypingEnv","trait",layout.id);
  definition(utils,"CodegenUnitDebugContext","struct",parent.id);
  definition(utils,"DefId","struct","rustc_span::def_id");
  same(ns,"DefId",find(utils,"DefId"));same(ns,"CodegenCx",find(utils,"CodegenCx"));
  same(ns,"DIScope",utils.find(["DIScope"])!);same(ns,"ty::TyCtxt",find(utils,"ty::TyCtxt"));
  same(names,"DefId",find(utils,"DefId"));same(names,"TyCtxt",find(utils,"ty::TyCtxt"));
  definition(ns,"Instance","struct",ty.id+"::instance");
  definition(ns,"ty::SymbolName","struct",ty.id);
  ensure(utils.find(["trace"])?.owner.id==="tracing::macros"&&utils.prelude("Option")&&ns.prelude("String"),"unresolved trace, Option or String");
  traceOperation(utils,"trace",rustTokens('"wide_pointer_kind: {:?} has layout {:?} (is_unsized? {})", pointee_tail_ty, layout, layout.is_unsized()'));
  for(const op of ["LLVMDIBuilderGetOrCreateArray","LLVMDIBuilderCreateNameSpace","FALSE"]){
    const scope=op==="LLVMDIBuilderGetOrCreateArray"?utils:ns;
    const b=find(scope,"llvm::"+op);
    ensure(b.name===op&&b.owner===abi.parent?.()&&(op==="FALSE"?b.kind==="const":!!b.foreignItem),"expected ffi import "+op);
  }
  signature(alias,"type CodegenCx<'ll,'tcx>=GenericCx<'ll,FullCx<'ll,'tcx>>;");
  signature(alias,"pub dbg_cx:Option<debuginfo::CodegenUnitDebugContext<'ll,'tcx>>,");
  signature(alias,"pub tcx:TyCtxt<'tcx>,");
  signature(alias.parent?.()?.child("type_of"),"pub(crate) fn size_of(&self,ty:Ty<'tcx>)->Size");
  signature(layout,"fn typing_env(&self)->ty::TypingEnv<'tcx>;");
  signature(layout,"fn layout_of(&self,ty:Ty<'tcx>)->Self::LayoutOfResult");
  signature(parent,"builder:DIBuilderBox<'ll>,");
  signature(parent,"namespace_map:RefCell<DefIdMap<&'ll DIScope>>,");
  signature(ty,"pub fn parent(self,id:DefId)->DefId");
  signature(ty,"pub struct SymbolName<'tcx>{pub name:&'tcx str,}");
  signature(ty.child("util"),"pub fn struct_tail_for_codegen(self,ty:Ty<'tcx>,typing_env:ty::TypingEnv<'tcx>,)->Ty<'tcx>");
  signature(sty,"pub type TyKind<'tcx>=ir::TyKind<TyCtxt<'tcx>>;");
  signature(sty,"pub fn new_imm_ptr(tcx:TyCtxt<'tcx>,ty:Ty<'tcx>)->Ty<'tcx>{Ty::new_ptr(tcx,ty,hir::Mutability::Not)}");
  signature(sty,"pub fn new_ptr(tcx:TyCtxt<'tcx>,ty:Ty<'tcx>,mutbl:ty::Mutability)->Ty<'tcx>{tcx.interners.intern_raw_ptr(ty,mutbl)}");
  signature(sty,"pub fn kind(self)->TyKind<'tcx>");
  signature(environment,"pub(super) fn intern_raw_ptr(&self,pointee:Ty<'tcx>,mutability:hir::Mutability,)->Ty<'tcx>");
  signature(environment,"pub fn def_key(self,id:impl IntoQueryKey<DefId>)->rustc_hir::definitions::DefKey");
  for(const arm of ["Str","Foreign(I::ForeignId)","Slice(I::Ty)","Dynamic(I::BoundExistentialPredicates,Region<I>)"])signature(kind,arm+",");
  const queries=ty.parent?.()?.child("queries");
  signature(queries,"query symbol_name(key:ty::Instance<'tcx>)->ty::SymbolName<'tcx>");
  signature(queries,"query is_reachable_non_generic(def_id:DefId)->bool");
  signature(queries,"query coroutine_kind(def_id:DefId)->Option<hir::CoroutineKind>");
  signature(queries,"query crate_name(_:CrateNum)->Symbol");
  for(const name of ["DIArray","DIDescriptor","DIScope"]){
    const b=utils.find([name]);
    ensure(b?.name===name&&b.kind==="type"&&b.owner.id===abi.id,"expected metadata alias");
    signature(abi.parent?.(),"type "+name+"="+(name==="DIDescriptor"?"Metadata":"DIDescriptor")+";");
  }
  const lookup=ctx.load(builder);
  ensure(lookup?.includes("export class DIBuilderBox<")&&lookup.includes("export abstract class DIBuilder<"),"missing builder or owner");
  const named=writeNames(ctx,names);
  const code=`import { BufferString } from "@rc2ts/compat";
import { Str } from "@rc2ts/c";
import type { DIBuilderBox } from ${q(ctx.relative(builder))};
import type { llvm } from ${q(ctx.relative(builder,"ffi"))};
import type * as type_names from ${q(named)};

export { DIBuilder } from ${q(ctx.relative(builder))};
export { assert_eq, Some, None, type Option, type bool } from "@rc2ts/compat";
export { trace } from "@rc2ts/flow";
export type DefId = type_names.DefId;
export type DIDescriptor = llvm.Metadata;
export type DIArray = DIDescriptor;
export type DIScope = DIDescriptor;
export class String extends BufferString {
    static with_capacity(_capacity: number) { return new String(); }
    as_ptr() { return new Str(this.value).as_ptr(); }
    len() { return Buffer.byteLength(this.value); }
}
${variantTags(kind,"TyKind")}
export const ty = TyKind;
export declare namespace ty {
    export interface SymbolName<T> { readonly name: string; readonly context?: T }
}
export interface Ty<T> { kind(): TyKind; readonly context?: T }
export const Ty = {
    new_imm_ptr<T>(tcx: TyCtxt<T>, ty: Ty<T>) { return Ty.new_ptr(tcx, ty, "Not"); },
    new_ptr<T>(tcx: TyCtxt<T>, ty: Ty<T>, mutbl: "Mut" | "Not") { return tcx.interners.intern_raw_ptr(ty, mutbl); }
};
export interface Instance<T> { readonly def: object; readonly args: object; readonly context?: T }
interface TyCtxt<T> extends type_names.TyCtxt {
    readonly types: { u8: Ty<T> };
    readonly interners: { intern_raw_ptr(ty: Ty<T>, mutbl: "Mut" | "Not"): Ty<T> };
    struct_tail_for_codegen(ty: Ty<T>, env: TypingEnv<T>): Ty<T>;
    is_reachable_non_generic(id: DefId): boolean;
    parent(id: DefId): DefId;
    symbol_name(instance: Instance<T>): ty.SymbolName<T>;
}
export interface TypingEnv<T> { readonly context?: T }
export interface HasTypingEnv<T> { typing_env(): TypingEnv<T> }
export interface Layout { is_sized(): boolean; is_unsized(): boolean }
export interface LayoutOf<T> { layout_of(ty: Ty<T>): Layout }
export interface CodegenUnitDebugContext<L, T> {
    readonly builder: DIBuilderBox<L>;
    readonly namespace_map: {
        borrow(): { get(key: DefId): DIScope | undefined };
        borrow_mut(): { insert(key: DefId, scope: DIScope): void };
    };
}
export interface CodegenCx<L = unknown, T = unknown> extends HasTypingEnv<T>, LayoutOf<T> {
    readonly dbg_cx: { as_ref(): { unwrap(): CodegenUnitDebugContext<L, T> } };
    readonly tcx: TyCtxt<T>;
    size_of(ty: Ty<T>): bigint;
}
`;
  ctx.provide(utils,"debug",code);
  return {types:ctx.relative(utils,"debug"),named};
}

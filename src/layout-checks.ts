import {bind} from "./choice-head";
import {enumStringRows,enumStringTable} from "./enum-string-table";
import {definition} from "./expansion-bridge";
import {signature,variantTags} from "./lint-handler";
import {find} from "./query-contract";
import {stringToken} from "./record-code";
import {attributes,type RecordIndex,type RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {queryEnvironment} from "./temp-projections";
import {need} from "./traversal-model";
import type {Directives} from "./use";

// Diagnostic derives with one primary span or a vector of spans. Retain
// every label, note and code, including their source order.
function report(s:RecordScope,name:string,multi:boolean){
  const b=find(s,"diagnostics::"+name),item=b.owner.source().items.get(name);
  need(item&&b.kind==="struct"&&b.owner.find(["ExternAbi"])?.owner===find(s,"ExternAbi").owner&&
    b.owner.find(["Span"])?.owner===find(s,"Span").owner&&b.owner.find(["Diagnostic"])?.name==="Diagnostic",
    "diagnostic bindings "+name);
  const [derive,diag,...notes]=item.attrs;
  const info=bind(diag,"diag(@@text,code=@code)");
  need(shape(derive,"derive(Diagnostic)")&&info&&/^E\d{4}$/.test(info.code[0])&&
    find(b.owner,info.code[0]).owner===find(s,"E0781").owner,"layout diagnostic code");
  const format=(lit:string)=>{
    const value=stringToken(lit);
    need(value&&!/[{}]/.test(value.replaceAll("{$abi}","")),"diagnostic argument");
    return value.split("{$abi}").map(x=>JSON.stringify(x)).join("+abi+");
  };
  const row=item.row.slice(item.start);
  const header=attributes(row,3);
  const field=multi?"spans":"span",ty=multi?"Span[]":"Span";
  need(row[0]==="struct"&&row[1]===name&&row[2]==="{"&&header.attrs.length<=2&&
    shape(header.attrs[0],"primary_span")&&
    shape(row.slice(header.end),"pub "+field+":"+(multi?"Vec<Span>":"Span")+",pub abi:ExternAbi,}"),"primary span");
  const labels=header.attrs.slice(1).map(a=>{const l=bind(a,"label(@@text)");need(l,"label");return format(l.text[0]);});
  const comments=notes.map(a=>{const n=bind(a,"note(@@text)");need(n,"note");return format(n.text[0]);});
  return `    ${name}({${field},abi}:{${field}:${ty},abi:ExternAbi}):Report{
        return {message:${format(info.text[0])},code:${Number(info.code[0].slice(1))},labels:[${labels}],notes:[${comments}],spans:${multi?"spans":"[span]"},abi}
    },`;
}

export function layoutChecks(ctx:RecordIndex,d:Directives){
  const s=ctx.scope;
  const uses=["rustc_abi::ExternAbi","rustc_errors::DiagCtxtHandle","rustc_errors::E0781","rustc_errors::struct_span_code_err",
    "rustc_hir","rustc_hir::HirId","rustc_middle::ty::layout::LayoutCx","rustc_middle::ty::layout::LayoutError",
    "rustc_middle::ty::layout::TyAndLayout","rustc_middle::ty","rustc_middle::ty::TyCtxt","rustc_middle::ty::TypeVisitableExt",
    "rustc_span::Span","rustc_span::bug","crate::diagnostics"];
  need(!d.modules.length&&d.uses.length===uses.length&&d.uses.every((u,i)=>!u.glob&&!u.vis&&!u.extern&&
    u.path.join("::")===uses[i]&&u.local===(uses[i]==="rustc_hir"?"hir":u.path.at(-1))),"layout imports");
  const abi=find(s,"ExternAbi"),env=definition(s,"TyCtxt","struct","rustc_middle::ty::context").parent?.();
  const layout=definition(s,"LayoutCx","struct","rustc_middle::ty::layout");
  const calc=definition(s,"rustc_abi::LayoutCalculator","struct","rustc_abi::layout");
  const layouts=definition(s,"rustc_abi::TyAndLayout","struct","rustc_abi::layout::ty");
  const ext=definition(s,"TypeVisitableExt","trait","rustc_type_ir::visit");
  const hir=definition(s,"hir::Node","enum","rustc_hir::hir"),sty=find(s,"ty::TyKind").owner;
  const types=definition(sty,"ir::TyKind","enum","rustc_type_ir::ty_kind");
  const ints=definition(s,"ty::IntTy","enum","rustc_ast_ir");
  need(env&&abi.owner.id==="rustc_abi::extern_abi"&&find(s,"LayoutError").owner===layout&&find(s,"TyAndLayout").owner===layout&&
    find(s,"ty::UintTy").owner===ints&&find(s,"ty::FloatTy").owner===ints&&find(s,"hir::TyKind").owner===hir&&
    find(s,"hir::ItemKind").owner===hir&&find(s,"HirId").owner===find(hir,"HirId").owner&&s.macro(["bug"])?.owner.id==="rustc_span::macros",
    "layout type bindings");
  const {data}=enumStringRows(abi,"as_str");
  for(const key of ["CmseNonSecureCall","CmseNonSecureEntry"])need(data.get(key)?.has(""),key);
  const abis=[...data.values()].flatMap(x=>[...x.values()]).join("|");
  const table=ctx.provide(abi.owner,"ExternAbi.as_str",enumStringTable(abi,"as_str").ts);
  const query=queryEnvironment(ctx,env);
  signature(env.parent?.()?.child("queries"),"query layout_of(key:ty::PseudoCanonicalInput<'tcx,Ty<'tcx>>)->Result<ty::layout::TyAndLayout<'tcx>,&'tcx ty::layout::LayoutError<'tcx>>{");
  signature(env.child("fold"),"pub fn instantiate_bound_regions_with_erased<T>(self,value:Binder<'tcx,T>)->T");
  signature(env.child("erase_regions"),"pub fn erase_and_anonymize_regions<T>(self,value:T)->T");
  signature(ext,"fn has_opaque_types(&self)->bool{self.has_type_flags(TypeFlags::HAS_TY_OPAQUE)}");
  signature(ext,"fn has_infer_types(&self)->bool{self.has_type_flags(TypeFlags::HAS_TY_INFER)}");
  signature(sty,"pub type PolyFnSig<'tcx>=Binder<'tcx,FnSig<'tcx>>;");
  signature(types.parent?.()?.child("binder"),"pub struct Binder<I:Interner,T>{value:T,bound_vars:I::BoundVarKinds,}");
  signature(types.parent?.()?.child("binder"),"pub fn skip_binder(self)->T{self.value}");
  signature(types.parent?.()?.child("binder"),"pub fn bound_vars(&self)->I::BoundVarKinds{self.bound_vars}");
  signature(types,"pub fn inputs(self)->I::FnInputTys");
  signature(types,"pub fn output(self)->I::Ty");
  signature(types,"Bool,Char,Int(IntTy),Uint(UintTy),Float(FloatTy),");
  for(const name of ["I64","U64","F64"])signature(ints,name+",");
  signature(hir,"FnPtr(&'hir FnPtrTy<'hir>),");
  signature(hir,"pub fn fn_sig(self)->Option<&'hir FnSig<'hir>>");
  signature(hir,"pub fn c_variadic(&self)->bool");
  const map=env.parent?.()?.child("hir")?.child("map");
  signature(map,"pub fn hir_node(self,id:HirId)->Node<'tcx>");
  signature(map,"pub fn parent_hir_node(self,hir_id:HirId)->Node<'tcx>");
  signature(map,"pub fn hir_span(self,hir_id:HirId)->Span");
  signature(layout,"pub type TyAndLayout<'tcx>=rustc_abi::TyAndLayout<'tcx,Ty<'tcx>>;");
  signature(layout,"pub struct LayoutCx<'tcx>{pub calc:abi::LayoutCalculator<TyCtxt<'tcx>>,pub typing_env:ty::TypingEnv<'tcx>,}");
  signature(layout,"impl<'tcx> LayoutCx<'tcx>{pub fn new(tcx:TyCtxt<'tcx>,typing_env:ty::TypingEnv<'tcx>)->Self{Self{calc:abi::LayoutCalculator::new(tcx),typing_env}}}");
  signature(calc,"pub struct LayoutCalculator<Cx>{pub cx:Cx,}");
  signature(calc,"impl<Cx:HasDataLayout> LayoutCalculator<Cx>{pub fn new(cx:Cx)->Self{Self{cx}}");
  signature(layouts,"pub fn peel_transparent_wrappers_from_non_1zst<C>(mut self,cx:&C)->Self");
  signature(layouts,"pub fn align(self)->Align{self.0.0.align}");
  signature(layouts,"pub fn size(self)->Size{self.0.0.size}");
  signature(layout,"pub enum LayoutError<'tcx>{Unknown(Ty<'tcx>),SizeOverflow(Ty<'tcx>),InvalidSimd{ty:Ty<'tcx>,kind:SimdLayoutError},TooGeneric(Ty<'tcx>),NormalizationFailure(Ty<'tcx>,NormalizationError<'tcx>),ReferencesError(ErrorGuaranteed),}");
  const macro=s.macro(["struct_span_code_err"]),rule=macro?.rules[0];
  need(rule&&macro?.owner===find(s,"rustc_errors::Diag").owner&&macro.rules.length===1&&shape(rule.pattern,"$dcx:expr,$span:expr,$code:expr,$($message:tt)*")&&
    shape(rule.expansion,"{$dcx.struct_span_err($span,format!($($message)*)).with_code($code)}")&&
    find(s,"E0781").owner.id==="rustc_errors::codes","layout diagnostic macro");
  const diagnostics=["CmseInputsStackSpill","CmseOutputStackSpill","CmseGeneric","CmseImplTrait"].map((n,i)=>report(s,n,i===0));
  const tags=[variantTags(hir,"Node","NodeTag"),variantTags(hir,"ItemKind","ItemKindTag"),variantTags(hir,"TyKind","TyKindTag"),
    ...["IntTy","UintTy","FloatTy"].map(n=>variantTags(ints,n,n+"Tag")),variantTags(types,"TyKind","Kind")];
  return ctx.provide(s,"inputs",`${tags.join("\n")}

import {ExternAbi as ABI} from "${table}"
import {TypingEnv as Env, type PseudoCanonicalInput} from "${query}"
export const ExternAbi=ABI
export {bug} from "@rc2ts/compat"
export type ExternAbi=${abis}

export type Span={lo:number,hi:number}
export type HirId={owner:number,local_id:number}
export namespace hir {
    export import Node=NodeTag
    export import ItemKind=ItemKindTag
    export import TyKind=TyKindTag
    export interface FnDecl { inputs:readonly {span:Span}[],output:{span():Span},c_variadic():boolean }
    export type Ref = {fn_sig():{decl:FnDecl}|null}&(
        {tag:Node.Ty,ty:{kind:{tag:TyKind.FnPtr,ptr:{decl:FnDecl}}|{tag:Exclude<TyKind,TyKind.FnPtr>}}}
        |{tag:Node.Item,item:{kind:ItemKind,span:Span}}|{tag:Exclude<Node,Node.Item|Node.Ty>})
}
export interface TypeVisitableExt { has_infer_types():boolean;has_opaque_types():boolean }
export interface Ty extends TypeVisitableExt {kind():{tag:Kind,value:number}}
export type LayoutCx={calc:{cx:TyCtxt},typing_env:Env<unknown>}
export interface TyAndLayout {
    ty:Ty
    layout:{size():{bytes():bigint},align():{bytes():bigint}}
    peel_transparent_wrappers_from_non_1zst(cx:LayoutCx):TyAndLayout
}
export namespace ty {
    export const TypingEnv=Env
    export type TypingEnv=import("${query}").TypingEnv<unknown>
    export interface PolyFnSig{skip_binder():FnSig;bound_vars():readonly object[]}
    export const Bool=Kind.Bool,Int=Kind.Int,Uint=Kind.Uint,Float=Kind.Float
    export import IntTy=IntTyTag
    export import UintTy=UintTyTag
    export import FloatTy=FloatTyTag
}
export interface FnSig {inputs():Inputs;output():Ty}
export class Inputs {
    constructor(private values:readonly Ty[]){}
    iter(){return this}
    zip(rhs:readonly {span:Span}[]){
        const out:{ty:Ty,hir_ty:{span:Span}}[]=[]
        let i=0
        for(const ty of this.values){
            if(i===rhs.length)break
            out.push({ty,hir_ty:rhs[i++]!})
        }
        return out
    }
}
export const LayoutError={
    UnknownTag:0,SizeOverflow:1,InvalidSimd:2,TooGeneric:3,NormalizationFailure:4,ReferencesError:5,
    Unknown(ty:Ty):LayoutError{return {tag:LayoutError.UnknownTag,ty}}
} as const
export type LayoutError = {tag:0|1|3,ty:Ty}|{tag:2,ty:Ty,kind:object}|{tag:4,ty:Ty,error:object}|{tag:5,error:object}
export interface TyCtxt {
    hir_node(id:HirId):hir.Ref
    parent_hir_node(id:HirId):hir.Ref
    hir_span(id:HirId):Span
    arena:{alloc(err:LayoutError):LayoutError}
    instantiate_bound_regions_with_erased(sig:ty.PolyFnSig):FnSig
    erase_and_anonymize_regions(sig:FnSig):FnSig
    layout_of(query:PseudoCanonicalInput<unknown,Ty>):{value:TyAndLayout,err:null}|{value:null,err:LayoutError}
}
export const E0781=781
export interface DiagCtxtHandle{
    struct_span_err(span:Span,message:string):{with_code(code:number):{emit():void}}
    emit_err(err:Report):void
}
export function struct_span_code_err(dcx:DiagCtxtHandle,span:Span,code:number,message:string){
    return dcx.struct_span_err(span,message).with_code(code)
}
type Report={message:string,code:number,labels:string[],notes:string[],spans:Span[],abi:ExternAbi}
export const diagnostics={
${diagnostics.join("\n")}
}
export const Ord={max(a:bigint,b:bigint){return a>b?a:b}}
export function next_multiple_of(value:bigint,m:bigint){return BigInt.asUintN(64,((value+m-1n)/m)*m)}
`);
}

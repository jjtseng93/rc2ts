import {read} from "./choice-head";
import {stringToken} from "./record-code";
import {decl} from "./receiver-types";
import {argumentBuilder} from "./argument-builder";
import {definition} from "./expansion-bridge";
import {instanceResolution} from "./instance-resolution";
import {attributePatterns} from "./lint-find";
import {signature,variantTags} from "./lint-handler";
import {find,same} from "./query-contract";
import type {RecordIndex} from "./record-index";
import {rustTokens} from "./rust";
import {queryEnvironment} from "./temp-projections";
import {need} from "./traversal-model";
import type {Directives} from "./use";

export function abiTestInputs(ctx:RecordIndex,d:Directives){
  const s=ctx.scope;
  const uses=["rustc_attr_ir::RustcAbiAttrKind","rustc_attr_ir::find_attr","rustc_hir::def::DefKind","rustc_hir::def_id::LocalDefId",
    "rustc_middle::ty::layout::FnAbiError","rustc_middle::ty::layout::LayoutError","rustc_middle::ty",
    ...["GenericArgs","Instance","Ty","TyCtxt"].map(x=>"rustc_middle::ty::"+x),"rustc_span::Span","rustc_span::span_bug","rustc_target::callconv::FnAbi",
    "super::layout_test::ensure_wf",...["AbiInvalidAttribute","AbiNe","AbiOf","UnrecognizedArgument"].map(x=>"crate::diagnostics::"+x)];
  need(!d.modules.length&&d.uses.length===uses.length&&d.uses.every((u,i)=>!u.glob&&!u.vis&&!u.extern&&
    u.path.join("::")===uses[i]&&u.local===u.path.at(-1)),"ABI report dependencies");
  const layout=definition(s,"FnAbiError","enum","rustc_middle::ty::layout");
  definition(s,"LayoutError","enum",layout.id);
  definition(s,"Span","struct","rustc_span::span_encoding");
  definition(s,"DefKind","enum","rustc_hir::def");
  const ids=definition(s,"LocalDefId","struct","rustc_span::def_id");
  const ty=definition(s,"Ty","struct","rustc_middle::ty");
  const root=ty.parent?.(),q=root?.child("queries");
  const attrs=definition(s,"RustcAbiAttrKind","enum","rustc_attr_ir::data_structures");
  const conv=definition(s,"FnAbi","struct","rustc_target::callconv");
  const canonical=definition(conv,"CanonAbi","enum","rustc_abi::canon_abi");
  need(ctx.recordExport?.(canonical,"CanonAbi","export const CanonAbi = {"),"translated calling conventions");
  signature(canonical,"pub enum CanonAbi{C,Rust,RustCold,RustPreserveNone,RustTail,Custom,Swift,Arm(ArmCall),GpuKernel,Interrupt(InterruptKind),X86(X86Call),}");
  const owner=definition(s,"Instance","struct","rustc_middle::ty::instance");
  const wf=definition(s,"ensure_wf","fn","rustc_passes::layout_test");
  need(q&&ctx.recordExport?.(wf,"ensure_wf","export function ensure_wf("),"translated well-formedness guard");
  for(const name of ["Ty","TyCtxt","LocalDefId","Span","DefKind","LayoutError"])same(wf,name,find(s,name));
  need(s.macro(["span_bug"])?.owner.id==="rustc_span::macros"&&s.prelude("format")&&s.prelude("Some"),"ABI diagnostic macros");
  signature(attrs,"pub enum RustcAbiAttrKind{Debug,AssertEq,}");
  const tags=attributePatterns(s,"find_attr",rustTokens("tcx,id,RustcAbi{attr_span,kind}=>(*attr_span,*kind)"),"tcx","id","RustcAbi{attr_span,kind}","(*attr_span,*kind)");
  need(tags.has("RustcAbi"),"ABI attribute");
  signature(attrs,"RustcAbi{attr_span:Span,kind:RustcAbiAttrKind,},");
  signature(ids,"impl From<LocalDefId> for DefId{fn from(local:LocalDefId)->DefId{local.to_def_id()}}");
  signature(layout,"pub enum FnAbiError<'tcx>{Layout(LayoutError<'tcx>),}");
  signature(layout,"Unknown(Ty<'tcx>),");
  signature(layout,'LayoutError::Unknown(ty)=>write!(f,"the type `{ty}` has an unknown layout"),');
  signature(conv,`pub struct FnAbi<'a,Ty>{pub args:Box<[ArgAbi<'a,Ty>]>,pub ret:ArgAbi<'a,Ty>,pub c_variadic:bool,pub fixed_count:u32,pub conv:CanonAbi,pub can_unwind:bool,}`);
  signature(conv,"pub fn eq_abi(&self,other:&Self)->bool");
  signature(q,"query fn_abi_of_fn_ptr(key:ty::PseudoCanonicalInput<'tcx,(ty::PolyFnSig<'tcx>,&'tcx ty::List<Ty<'tcx>>)>) ->Result<&'tcx rustc_target::callconv::FnAbi<'tcx,Ty<'tcx>>,&'tcx ty::layout::FnAbiError<'tcx>>");
  signature(ty,"pub fn fn_abi_of_instance(self,query:ty::PseudoCanonicalInput<'tcx,(ty::Instance<'tcx>,&'tcx ty::List<Ty<'tcx>>)>,)->Result<&'tcx FnAbi<'tcx,Ty<'tcx>>,&'tcx FnAbiError<'tcx>>");
  const kinds=definition(definition(s,"ty::TyKind","type","rustc_middle::ty::sty"),"ir::TyKind","enum","rustc_type_ir::ty_kind");
  signature(kinds,"FnPtr(ty::Binder<I,FnSigTys<I>>,FnHeader<I>),");
  signature(kinds,"Tuple(I::Tys),");
  signature(kinds,"pub fn with(self,hdr:FnHeader<I>)->ty::Binder<I,FnSig<I>>");
  const diags=["AbiInvalidAttribute","AbiNe","AbiOf","UnrecognizedArgument"];
  for(const key of diags)definition(s,key,"struct","rustc_passes::diagnostics");
  same(ty,"FnAbi",find(s,"FnAbi"));
  same(ty,"FnAbiError",find(s,"FnAbiError"));
  signature(ty,"pub fn item_name(self,id:impl IntoQueryKey<DefId>)->Symbol");
  const messages=diags.map(key=>{
    const spec=decl(find(s,key));
    need(spec.attrs.length===2&&spec.attrs[0].join("")==="derive(Diagnostic)","ABI diagnostic derive");
    const template=stringToken(read(spec.attrs[1],"diag(@@diag)").diag[0]);
    const fields=key==="AbiOf"?["fn_name","fn_abi"]:key==="AbiNe"?["left","right"]:[];
    read(spec.row.slice(spec.start),"struct "+key+"{#[primary_span] pub span:Span,"+fields.map(n=>"pub "+n+":"+(n==="fn_name"?"Symbol":"String")+",").join("")+"}");
    need(template&&fields.every(n=>template.includes("{$"+n+"}")),"ABI diagnostic template");
    const parts=template.split(/(\{\$\w+\})/g).map(t=>{
      if(fields.includes(t.slice(2,-1))&&t.startsWith("{$"))return "d."+t.slice(2,-1);
      need(!/[{}]/.test(t),"ABI diagnostic placeholder");return JSON.stringify(t);
    });
    return "export function "+key+"(d:{span:Span"+fields.map(n=>","+n+":string").join("")+"}){return {span:d.span,message:"+parts.filter(t=>t!=='""').join("+")+"}}";
  });
  const list=ty.child("list");
  signature(list,"pub type List<T>=RawList<(),T>;");
  signature(list,"pub fn len(&self)->usize{self.skel.len}");
  signature(list,"pub fn as_slice(&self)->&[T]{self}");
  signature(list,"impl_list_empty!((),());");
  signature(list,"impl<T>RawList<$header_ty,T>{#[inline(always)]pub fn empty<'a>()->&'a RawList<$header_ty,T>{#[repr(align(64))]struct MaxAlign;static EMPTY:ListSkeleton<$header_ty,MaxAlign>=ListSkeleton{header:$header_init,len:0,data:[]};assert!(align_of::<T>()<=align_of::<MaxAlign>());unsafe{&*((&raw const EMPTY)as *const RawList<$header_ty,T>)}}");
  const provider=ctx.link(wf);
  const query=queryEnvironment(ctx,ty);
  const args=find(s,"GenericArgs");
  const generic=argumentBuilder(ctx,q,args,"identity_for_item");
  const resolve=instanceResolution(ctx,owner);
  const inputs=ctx.provide(s,"inputs",`import type {CanonAbi} from "${ctx.link(canonical)}"
import * as q from "${resolve.inputs}"
import * as Instance from "${resolve.spec}"
import {GenericArgs as Builder} from "${generic.generic}"
import type * as base from "type:${args.owner.id}::@inputs"
import {TypingEnv,type ParamEnv,type PseudoCanonicalInput} from "${query}"
import type * as l from "${provider}/@inputs"
import type {Result} from "@rc2ts/compat"
export type {Result}
export {Instance}
export {DefKind} from "${resolve.inputs}"
export type Span=l.Span
export interface LocalDefId extends l.LocalDefId,base.Into<base.DefId>{}
type Args=base.GenericArgs<unknown>&q.GenericArgs<unknown>
export const GenericArgs={
    identity_for_item(tcx:TyCtxt,id:LocalDefId):Args{
        // mk_args interns the slice and supplies its TypeVisitable implementation.
        return Builder.identity_for_item(tcx,id) as Args
    }
}
${variantTags(attrs,"RustcAbiAttrKind")}
${variantTags(kinds,"TyKind")}
const Env=TypingEnv
export namespace ty {
    export const FnPtr=TyKind.FnPtr,Tuple=TyKind.Tuple
    export const TypingEnv=Env
    export type TypingEnv=EnvType
    export class List<T>{
        constructor(readonly skel:readonly T[]){}
        static empty(){return EMPTY}
        len(){return this.skel.length}
        as_slice(){return this.skel}
    }
}
const EMPTY=new ty.List<never>(Object.freeze([] as const))
type EnvType=TypingEnv<unknown>
export const RustcAbi=${[...tags.keys()].indexOf("RustcAbi")}
type Attr={tag:1|2}|{tag:0,v0:number|{tag:number}|{tag:typeof RustcAbi,attr_span:Span,kind:RustcAbiAttrKind}}
export function find_attr(tcx:TyCtxt,id:LocalDefId,tag:typeof RustcAbi){
    for(const attr of tcx.hir_attrs(tcx.local_def_id_to_hir_id(id))){
        if(attr.tag===0&&typeof attr.v0!=="number"&&attr.v0.tag===tag){
            if(!("kind" in attr.v0&&"attr_span" in attr.v0))throw Error("missing attribute payload")
            return attr.v0
        }
    }
    return null
}
// The verified FnAbiError enum only wraps LayoutError.
export type FnAbiError=l.LayoutError
export const LayoutError={
    Unknown(t:Ty){return {to_string(){return "the type \`"+t.display()+"\` has an unknown layout"}}}
}
interface ArgAbi {eq_abi(other:ArgAbi):boolean}
export interface FnAbi extends l.Debug {
    readonly args:readonly ArgAbi[]
    readonly ret:ArgAbi
    readonly c_variadic:boolean
    readonly fixed_count:number
    readonly conv:CanonAbi
    readonly can_unwind:boolean
}
type Kind={tag:TyKind.FnPtr,sig_tys:{with(hdr:object):object},hdr:object}|{tag:TyKind.Tuple,fields:readonly Ty[]}|{tag:Exclude<TyKind,TyKind.FnPtr|TyKind.Tuple>}
export interface Ty extends l.Ty{kind():Kind}
export type Diagnostic={span:Span,message:string}
export interface TyCtxt extends l.WfContext,base.TyCtxt<unknown>,q.TyCtxt<unknown>{
    mk_args(args:readonly base.GenericArg<unknown>[]):Args
    features():{rustc_attrs():boolean}
    hir_crate_items():{definitions():readonly LocalDefId[]}
    local_def_id_to_hir_id(id:LocalDefId):object
    hir_attrs(id:object):readonly Attr[]
    param_env_normalized_for_post_analysis(id:LocalDefId):ParamEnv<unknown>
    type_of(id:LocalDefId):{instantiate_identity():{skip_norm_wip():Ty}}
    def_span(id:LocalDefId):Span
    item_name(id:LocalDefId):string
    fn_abi_of_instance(q:PseudoCanonicalInput<unknown,readonly [q.Instance<unknown>,ty.List<Ty>]>):Result<FnAbi,FnAbiError>
    fn_abi_of_fn_ptr(q:PseudoCanonicalInput<unknown,readonly [object,ty.List<Ty>]>):Result<FnAbi,FnAbiError>
    dcx():{emit_err(value:Diagnostic):void,span_fatal(span:Span,message:string):never}
}
${messages.join("\n")}
export function format(pattern:string,abi:FnAbi){return pattern.replace("{:#?}",()=>abi.debug(true))}
export function span_bug(span:Span,message:string):never{throw Error(message,{cause:span})}
`);
  return {inputs,provider};
}

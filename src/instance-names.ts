import {argumentBuilders} from "./argument-builder";
import {definition} from "./expansion-bridge";
import {instanceResolution} from "./instance-resolution";
import {signature} from "./lint-handler";
import {find} from "./query-contract";
import type {RecordIndex} from "./record-index";
import {project,queryEnvironment} from "./temp-projections";
import {need} from "./traversal-model";

// Exported items and MIR queries both need the same substitutions,
// escape check, visitor and resolution query. Keep a named subclass for
// callers which also receive a thread-local shim or a resolved instance.
export function instanceNames(ctx:RecordIndex){
  const s=ctx.scope;
  const ty=definition(s,"Ty","struct","rustc_middle::ty");
  const cx=definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  const root=ty.parent?.(),query=root?.child("queries");
  need(query,"instance query module");
  const item=find(s,"ty::Instance"),owner=item.owner;
  const generic=find(s,"GenericArgs"),args=generic.owner;
  const ids=definition(s,"DefId","struct","rustc_span::def_id");
  definition(s,"LOCAL_CRATE","const",ids.id);
  signature(ids,"pub const LOCAL_CRATE:CrateNum=CrateNum::ZERO;");
  signature(ids,"pub fn is_local(self)->bool{self.krate==LOCAL_CRATE}");
  signature(ids,"pub struct StableCrateId(pub(crate) Hash64);");
  signature(ids,"impl fmt::LowerHex for StableCrateId{fn fmt(&self,f:&mut fmt::Formatter<'_>)->fmt::Result{fmt::LowerHex::fmt(&self.0,f)}}");
  const hash=definition(ids,"Hash64","struct","rustc_hashes");
  signature(hash,"pub struct Hash64{inner:u64,}");
  signature(hash,"fmt::LowerHex::fmt(&self.inner,f)");
  const span=definition(owner,"DUMMY_SP","const","rustc_span::span_encoding");
  signature(span,"pub const DUMMY_SP:Span=InlineCtxt::try_new_span(0,0,0).unwrap();");
  signature(span,"pub fn is_dummy(self)->bool{");
  signature(ty,"pub struct SymbolName<'tcx>{pub name:&'tcx str,}");
  signature(ty.child("sty"),"pub fn ty_adt_def(self)->Option<AdtDef<'tcx>>{");
  signature(ty.child("adt"),"pub fn did(self)->DefId{");
  signature(ty.child("print")?.child("pretty"),"pub fn def_path_str_with_args(self,def_id:impl IntoQueryKey<DefId>,args:ty::GenericArgs<'t>,)->String{");
  signature(root?.child("hir")?.child("map"),"pub fn hir_span_if_local(self,id:DefId)->Option<Span>{");
  signature(root?.child("middle")?.child("lang_items"),"pub fn require_lang_item(self,lang_item:LangItem,span:Span)->DefId{");
  signature(ty.child("generics"),"pub kind:GenericParamDefKind,");
  signature(ty.child("generics"),"pub enum GenericParamDefKind{Lifetime,Type{has_default:bool,synthetic:bool,},Const{");
  signature(cx,"pub fn stable_crate_id(self,crate_num:CrateNum)->StableCrateId{");
  signature(cx,"pub fn dcx(self)->DiagCtxtHandle<'tcx>{");
  signature(find(cx,"DiagCtxtHandle").owner,"pub fn emit_fatal(self,fatal:impl Diagnostic<'a>)->!{");
  signature(owner,"Shim(ShimKind<'tcx>),");
  signature(owner,"ThreadLocal(DefId),");
  signature(query,"query symbol_name(key:ty::Instance<'tcx>)->ty::SymbolName<'tcx>{");
  signature(query,"query crate_name(_:CrateNum)->Symbol{");
  signature(query,"query def_span(def_id:DefId)->Span{");
  const error=definition(owner,"ErrorGuaranteed","struct","rustc_span");
  signature(error,"#[derive(Clone, Copy, Debug, Hash, PartialEq, Eq, PartialOrd, Ord)] #[derive(StableHash)] pub struct ErrorGuaranteed(());");
  const diag=definition(owner,"diagnostics::TypeLengthLimit","struct","rustc_middle::diagnostics");
  signature(diag,"pub(crate) struct TypeLengthLimit<'tcx>{#[primary_span]pub span:Span,pub instance:Instance<'tcx>,pub type_length:usize,}");
  signature(args,"pub struct GenericArgs<'tcx>(&'tcx GenericArgsUnsized<'tcx>);");
  signature(args,"pub type GenericArgsUnsized<'tcx>=List<GenericArg<'tcx>>;");
  signature(args,"pub fn empty()->Self{Self::from_args(List::empty())}");
  signature(args,"pub fn from_args(args:&'tcx GenericArgsUnsized<'tcx>)->Self{Self(args)}");
  const list=ty.child("list");
  signature(list,"pub type List<T>=RawList<(),T>;");
  signature(list,"impl_list_empty!((),());");
  signature(list,"impl<T>RawList<$header_ty,T>{#[inline(always)]pub fn empty<'a>()->&'a RawList<$header_ty,T>{#[repr(align(64))]struct MaxAlign;static EMPTY:ListSkeleton<$header_ty,MaxAlign>=ListSkeleton{header:$header_init,len:0,data:[]};assert!(align_of::<T>()<=align_of::<MaxAlign>());unsafe{&*((&raw const EMPTY)as *const RawList<$header_ty,T>)}}");
  const table=definition(owner,"LangItem","enum","rustc_attr_ir::lang_items");
  need(ctx.recordExport?.(table,"LangItem","export const LangItem:")&&
     ["DropGlue","AsyncDropInPlace"].every(tag=>owner.variant(["LangItem",tag])?.owner===table),"translated language items");
  const language=ctx.link(table);
  queryEnvironment(ctx,ty);
  argumentBuilders(ctx,query,generic,item,"identity_for_item","new_raw");
  instanceResolution(ctx,owner);
  const api=ctx.provide(owner,"names",`import type * as base from "./@generic_args";
import type {Instance as Raw} from "./instance.Instance";
import type * as q from "./instance.resolve.inputs";
import {GenericArgs as Builder} from "./generic_args.GenericArgs";
import {TypingEnv} from "./mod.queryEnv";
import {LangItem} from "${language}";
import {span_bug as fail} from "@rc2ts/host";
export {LangItem,TypingEnv};
export {bug} from "@rc2ts/host";
export type DefId=base.DefId&{is_local():boolean;debug(pretty:boolean):string};
export interface Span{lo:number;hi:number;is_dummy():boolean}
export const DUMMY_SP:Span={lo:0,hi:0,is_dummy(){return this.lo===0&&this.hi===0}};
export const GenericParamDefKind={Lifetime:"Lifetime",Type:"Type",Const:"Const"} as const;
interface Param extends base.ty.GenericParamDef {kind:keyof typeof GenericParamDefKind}
export type GenericArgs<T>=base.GenericArgs<T>&q.GenericArgs<T>;
// Empty GenericArgs is a transparent, interned reference to the zero-length List.
const EMPTY=Object.freeze([] as const);
export const GenericArgs={
    for_item:Builder.for_item,
    empty(){return EMPTY}
};
export type Ty<T>={
    into():base.GenericArg<T>;
    ty_adt_def():{did():DefId}|null;
};
export type Instance<T>=q.Instance<T>;
export type SymbolName<T>={name:string};
type TypeLengthLimit<T>={span:Span;instance:Raw<T>;type_length:bigint};
export const diagnostics={TypeLengthLimit<T>(fields:TypeLengthLimit<T>){return fields}};
export function span_bug(span:Span,pattern:string,def:string,instance?:{ok:false;error:object}):never{
    // The debug-only unit payload is independent of its JS representation.
    const message=pattern.replace("{instance:#?}",()=>instance?"Err(\\n    ErrorGuaranteed(\\n        (),\\n    ),\\n)":"").replace("{}",()=>def);
    return fail(span,message);
}
export function borrow<T>(env:TypingEnv<T>):q.TypingEnv<T>{
    return {as_query_input(pair){return TypingEnv.as_query_input(env,pair)}};
}
export class Shim{constructor(readonly def:{Shim:{ThreadLocal:DefId}},readonly args:typeof EMPTY){}}
export const InstanceKind={Shim(x:{ThreadLocal:DefId}){return {Shim:x}}};
export const ShimKind={ThreadLocal(id:DefId){return {ThreadLocal:id}}};
export interface TyCtxt<T> extends base.TyCtxt<T>,q.TyCtxt<T>{
    lifetimes:{re_erased:{into():base.GenericArg<T>}};
    generics_of(id:base.DefId):base.ty.Generics&{own_params:readonly Param[]};
    mk_args(args:readonly base.GenericArg<T>[]):GenericArgs<T>;
    require_lang_item(lang_item:LangItem,span:Span):DefId;
    symbol_name(instance:Raw<T>|Instance<T>|Shim):SymbolName<T>;
    crate_name(krate:number):string;
    stable_crate_id(krate:number):bigint;
    def_span(id:DefId):Span;
    dcx():{emit_fatal(message:TypeLengthLimit<T>):never};
    def_path_str_with_args(id:DefId,args:GenericArgs<T>):string;
    hir_span_if_local(id:DefId):Span|null;
}
`);
  const spec=project(ctx,owner,"dispatch",[["impl<'tcx>Instance<'tcx>",
    `pub fn mono(tcx: TyCtxt<'tcx>, def_id: DefId) -> Instance<'tcx> {
        let args = GenericArgs::for_item(tcx, def_id, |param, _| match param.kind {
            ty::GenericParamDefKind::Lifetime => tcx.lifetimes.re_erased.into(),
            ty::GenericParamDefKind::Type { .. } => {
                bug!("Instance::mono: {:?} has type parameters", def_id)
            }
            ty::GenericParamDefKind::Const { .. } => {
                bug!("Instance::mono: {:?} has const parameters", def_id)
            }
        });

        Instance::new_raw(def_id, args)
    }`,
    `pub fn expect_resolve(
        tcx: TyCtxt<'tcx>,
        typing_env: ty::TypingEnv<'tcx>,
        def_id: DefId,
        args: GenericArgs<'tcx>,
        span: Span,
    ) -> Instance<'tcx> {



        let span_or_local_def_span =
            || if span.is_dummy() && def_id.is_local() { tcx.def_span(def_id) } else { span };

        match ty::Instance::try_resolve(tcx, typing_env, def_id, args) {
            Ok(Some(instance)) => instance,
            Ok(None) => {
                let type_length = type_length(args);
                if !tcx.type_length_limit().value_within_limit(type_length) {
                    tcx.dcx().emit_fatal(diagnostics::TypeLengthLimit {



                        span: span_or_local_def_span(),
                        instance: Instance::new_raw(def_id, args),
                        type_length,
                    });
                } else {
                    span_bug!(
                        span_or_local_def_span(),
                        "failed to resolve instance for {}",
                        tcx.def_path_str_with_args(def_id, args)
                    )
                }
            }
            instance => span_bug!(
                span_or_local_def_span(),
                "failed to resolve instance for {}: {instance:#?}",
                tcx.def_path_str_with_args(def_id, args)
            ),
        }
    }`,
    `pub fn resolve_drop_glue(tcx: TyCtxt<'tcx>, ty: Ty<'tcx>) -> ty::Instance<'tcx> {
        let def_id = tcx.require_lang_item(LangItem::DropGlue, DUMMY_SP);
        let args = tcx.mk_args(&[ty.into()]);
        Instance::expect_resolve(
            tcx,
            ty::TypingEnv::fully_monomorphized(),
            def_id,
            args,
            ty.ty_adt_def().and_then(|adt| tcx.hir_span_if_local(adt.did())).unwrap_or(DUMMY_SP),
        )
    }`,
    `pub fn resolve_async_drop_in_place(tcx: TyCtxt<'tcx>, ty: Ty<'tcx>) -> ty::Instance<'tcx> {
        let def_id = tcx.require_lang_item(LangItem::AsyncDropInPlace, DUMMY_SP);
        let args = tcx.mk_args(&[ty.into()]);
        Instance::expect_resolve(
            tcx,
            ty::TypingEnv::fully_monomorphized(),
            def_id,
            args,
            ty.ty_adt_def().and_then(|adt| tcx.hir_span_if_local(adt.did())).unwrap_or(DUMMY_SP),
        )
    }`,
    `pub fn resolve_async_drop_in_place_poll(
        tcx: TyCtxt<'tcx>,
        def_id: DefId,
        ty: Ty<'tcx>,
    ) -> ty::Instance<'tcx> {
        let args = tcx.mk_args(&[ty.into()]);
        Instance::expect_resolve(tcx, ty::TypingEnv::fully_monomorphized(), def_id, args, DUMMY_SP)
    }`,
  ]],`import {DefId,Ty,TyCtxt,Span,GenericArgs,GenericParamDefKind,LangItem,DUMMY_SP,TypingEnv,bug,span_bug,diagnostics,Instance as Resolved,borrow} from "./instance.names";
import {Instance as Raw} from "./instance.Instance";
import {type_length,try_resolve} from "./instance.resolve";
export class Instance<tcx> extends Raw<tcx>{
  constructor(value:Raw<tcx>){
    super();
    this.def=value.def;
    this.args=value.args;
  }
  static new_raw<tcx>(def_id:DefId,args:Raw<tcx>["args"]){
    return new Instance(Raw.new_raw(def_id,args))
  }
  static mono<tcx>(tcx:TyCtxt<tcx>,def_id:DefId){
    let args=GenericArgs.for_item(tcx,def_id,(param,_)=>{
        switch("kind" in param?param.kind:null){
            case GenericParamDefKind.Lifetime:return tcx.lifetimes.re_erased.into();
            case GenericParamDefKind.Type:return bug("Instance::mono: {:?} has type parameters",def_id.debug(false));
            case GenericParamDefKind.Const:return bug("Instance::mono: {:?} has const parameters",def_id.debug(false));
            default:throw Error("invalid generic kind");
        }
    });
    return Instance.new_raw(def_id,args)
  }
  static expect_resolve<tcx>(
    tcx:TyCtxt<tcx>,typing_env:TypingEnv<tcx>,def_id:DefId,args:GenericArgs<tcx>,span:Span
  ):Resolved<tcx>{
    let span_or_local_def_span=()=>span.is_dummy()&&def_id.is_local()?tcx.def_span(def_id):span;
    let instance=try_resolve(tcx,borrow(typing_env),def_id,args);
    if(instance.ok){
        if(instance.value!==null)return instance.value;
        let length=type_length(args);
        if(!tcx.type_length_limit().value_within_limit(length)){
            return tcx.dcx().emit_fatal(diagnostics.TypeLengthLimit({
                span:span_or_local_def_span(),
                instance:Instance.new_raw(def_id,args),
                type_length:length,
            }));
        }else{
            return span_bug(span_or_local_def_span(),"failed to resolve instance for {}",tcx.def_path_str_with_args(def_id,args));
        }
    }
    return span_bug(span_or_local_def_span(),"failed to resolve instance for {}: {instance:#?}",tcx.def_path_str_with_args(def_id,args),instance);
  }
  static resolve_drop_glue<tcx>(tcx:TyCtxt<tcx>,ty:Ty<tcx>):Resolved<tcx>{
    let def_id=tcx.require_lang_item(LangItem.DropGlue,DUMMY_SP);
    let args=tcx.mk_args([ty.into()]);
    let adt=ty.ty_adt_def();
    return Instance.expect_resolve(
        tcx,
        TypingEnv.fully_monomorphized(),
        def_id,
        args,
        adt?tcx.hir_span_if_local(adt.did())??DUMMY_SP:DUMMY_SP,
    )
  }
  static resolve_async_drop_in_place<tcx>(tcx:TyCtxt<tcx>,ty:Ty<tcx>):Resolved<tcx>{
    let def_id=tcx.require_lang_item(LangItem.AsyncDropInPlace,DUMMY_SP);
    let args=tcx.mk_args([ty.into()]);
    let adt=ty.ty_adt_def();
    return Instance.expect_resolve(
        tcx,
        TypingEnv.fully_monomorphized(),
        def_id,
        args,
        adt?tcx.hir_span_if_local(adt.did())??DUMMY_SP:DUMMY_SP,
    )
  }
  static resolve_async_drop_in_place_poll<tcx>(tcx:TyCtxt<tcx>,def_id:DefId,ty:Ty<tcx>):Resolved<tcx>{
    let args=tcx.mk_args([ty.into()]);
    return Instance.expect_resolve(tcx,TypingEnv.fully_monomorphized(),def_id,args,DUMMY_SP)
  }
}
`);
  return {api,spec};
}

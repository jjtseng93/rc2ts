import {definition} from "./expansion-bridge";
import {traceOperation} from "./flow-bindings";
import type {Row} from "./item-syntax";
import {signature,variantTags} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {queryEnvironment} from "./temp-projections";
import {need} from "./traversal-model";
import {patterns} from "./type-patterns";
import type {Directives} from "./use";

export function typeTreeInputs(ctx:RecordIndex,d:Directives,event:Row){
  const paths=new Set(["rustc_span::bug","tracing::trace","crate::ty::context::TyCtxt","crate::ty","crate::ty::Ty",
    ...["FncTree","Kind","Type","TypeTree"].map(n=>"rustc_ast::expand::typetree::"+n)]);
  const s=ctx.scope;
  for(const u of d.uses)need(!u.vis&&!u.glob&&!u.extern&&u.path.at(-1)===u.local&&paths.delete(u.path.join("::")),"type tree import "+u.local);
  need(!paths.size&&!d.modules.length&&["Some","Ok","Vec"].every(n=>s.prelude(n))&&s.primitive("isize")&&s.primitive("usize"),"type tree prelude");
  traceOperation(s,"trace",event);
  definition(s,"bug","macro","rustc_span::macros");
  const tree=definition(s,"TypeTree","struct","rustc_ast::expand::typetree");
  definition(s,"FncTree","struct",tree.id);
  definition(s,"Type","struct",tree.id);
  definition(s,"Kind","enum",tree.id);
  const code=ctx.load(tree);
  need(code?.includes("export class TypeTree extends")&&code.includes("export interface FncTree")&&
    code.includes("static from_ty(")&&code.includes("export enum Kind"),"complete type tree support");
  signature(tree,"pub struct TypeTree(pub Vec<Type>);");
  signature(tree,"pub struct FncTree{pub args:Vec<TypeTree>,pub ret:TypeTree,}");
  const tcx=definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  const type=definition(s,"Ty","struct","rustc_middle::ty");
  const sty=definition(s,"ty::TyKind","type",type.id+"::sty");
  const t=definition(sty,"ir::TyKind","enum","rustc_type_ir::ty_kind");
  const kinds=patterns(t);
  definition(s,"ty::TypingEnv","struct",type.id);
  signature(sty,"pub type TyKind<'tcx>=ir::TyKind<TyCtxt<'tcx>>;");
  signature(sty,"pub fn kind(self)->TyKind<'tcx>");
  signature(sty,"pub fn is_fn(self)->bool");
  signature(sty,"pub fn fn_sig(self,tcx:TyCtxt<'tcx>)->PolyFnSig<'tcx>");
  signature(sty,"pub fn builtin_deref(self,explicit:bool)->Option<Ty<'tcx>>");
  signature(t,"pub fn inputs(self)->I::FnInputTys");
  signature(t,"pub fn output(self)->I::Ty");
  signature(t,"IntVar(IntVid),");
  signature(t,"FloatVar(FloatVid),");
  signature(type.child("fold"),"pub fn instantiate_bound_regions_with_erased<T>(self,value:Binder<'tcx,T>)->T");
  signature(type.child("util"),"pub fn struct_tail_for_codegen(self,ty:Ty<'tcx>,typing_env:ty::TypingEnv<'tcx>,)->Ty<'tcx>");
  signature(type.child("util"),"pub fn primitive_size(self,tcx:TyCtxt<'tcx>)->Size");
  signature(type.child("adt"),"pub fn is_struct(self)->bool");
  signature(type.child("adt"),"pub fn is_box(self)->bool");
  signature(type.child("adt"),"pub fn all_fields(self)->impl Iterator<Item=&'tcx FieldDef>+Clone");
  signature(type,"pub fn ty(&self,tcx:TyCtxt<'tcx>,args:GenericArgs<'tcx>)->Unnormalized<'tcx,Ty<'tcx>>");
  signature(t.parent?.()?.child("unnormalized"),"pub fn skip_norm_wip(self)->T{self.value}");
  signature(t.parent?.()?.child("sty")?.child("consts"),"pub fn try_to_target_usize(self,interner:I)->Option<u64>");
  signature(type.parent?.()?.child("queries"),"query layout_of(key:ty::PseudoCanonicalInput<'tcx,Ty<'tcx>>)->Result<ty::layout::TyAndLayout<'tcx>,&'tcx ty::layout::LayoutError<'tcx>>");
  const abi=definition(s,"rustc_abi::Size","struct","rustc_abi");
  signature(abi,"pub fn bytes_usize(self)->usize");
  signature(abi,"pub fn pointer_size(&self)->Size");
  signature(abi,"pub fn offset(&self,i:usize)->Size");
  const diff=definition(s,"rustc_session::config::AutoDiff","enum","rustc_session::config");
  signature(diff.parent?.()?.child("options"),"autodiff:Vec<crate::config::AutoDiff>=");
  signature(tcx,"pub sess:&'tcx Session,");
  const env=queryEnvironment(ctx,type);
  const model=ctx.provide(s,"inputs",`import {TypingEnv as Env,type TypingEnv,type PseudoCanonicalInput} from "${env}"
export {Vec,type usize,type isize,Some,type Option} from "@rc2ts/compat"
export {trace} from "@rc2ts/flow"
${variantTags(diff,"AutoDiff")}
export const rustc_session={config:{AutoDiff}}
${variantTags(t,"TyKind","Tag")}
${variantTags(t,"InferTy","InferTag")}
export namespace ty{
    export const TypingEnv=Env
    export const {${[...kinds.keys()].join(",")}}=Tag
    export const {IntVar,FloatVar}=InferTag
}
interface Vector<T>{iter():Iterable<T>;is_empty():boolean}
interface Field<I>{ty(tcx:TyCtxt<I>,args:object):{skip_norm_wip():Ty<I>}}
interface Adt<I>{is_box():boolean;is_struct():boolean;all_fields():{enumerate():Iterable<readonly [number,Field<I>]>}}
export type Kind<I>=
    | {tag:Tag.Slice;element_ty:Ty<I>}
    | {tag:Tag.Array;element_ty:Ty<I>;len_const:{try_to_target_usize(tcx:TyCtxt<I>):bigint|null}}
    | {tag:Tag.Adt;def:Adt<I>;args:object}
    | {tag:Tag.Tuple;tuple_types:Vector<Ty<I>>}
    | {tag:Tag.Infer;infer:InferTag}
    | {tag:Exclude<Tag,Tag.Slice|Tag.Array|Tag.Adt|Tag.Tuple|Tag.Infer>}
export interface Size{bytes_usize():number;bytes():bigint}
export interface Ty<I>{
    kind():Kind<I>
    debug():string
    toString():string
    is_fn():boolean
    fn_sig(tcx:TyCtxt<I>):object
    builtin_deref(explicit:boolean):Ty<I>|null
    primitive_size(tcx:TyCtxt<I>):Size
}
interface Layout{size:Size;fields:{offset(i:number):Size}}
export interface TyCtxt<I>{
    sess:{opts:{unstable_opts:{autodiff:{contains(opt:AutoDiff):boolean}}}}
    data_layout:{pointer_size():Size}
    types:{f16:Ty<I>;f32:Ty<I>;f64:Ty<I>;f128:Ty<I>}
    instantiate_bound_regions_with_erased(sig:object):{inputs():Vector<Ty<I>>;output():Ty<I>}
    struct_tail_for_codegen(t:Ty<I>,env:TypingEnv<I>):Ty<I>
    layout_of(key:PseudoCanonicalInput<I,Ty<I>>):{ok:true;value:Layout}|{ok:false;error:unknown}
}
export function bug(pattern:string,t:{toString():string;debug():string}):never{
    throw Error(pattern.replace(/\\{(?::\\?)?\\}/,m=>m==="{}"?t.toString():t.debug()))
}
export function debug_assert_eq<T>(x:T,y:T){if(x!==y)throw Error("assertion failed")}
`);
  return {model,tree:ctx.link(tree)};
}

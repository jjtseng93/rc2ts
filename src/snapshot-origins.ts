// Validate all the concrete key providers behind the generic range.
// Preserve the shared folder input, including every upstream tag.
import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

export function origins(ctx:RecordIndex){
  const s=ctx.scope;
  const owner=definition(s,"InferCtxt","struct","rustc_infer::infer");
  const parent=definition(s,"VariableLengths","struct",owner.id+"::snapshot");
  definition(s,"InferCtxtInner","struct",owner.id);
  definition(s,"RegionVariableOrigin","enum",owner.id);
  definition(s,"UnificationTable","type",owner.id);
  const tv=definition(s,"TypeVariableOrigin","struct",owner.id+"::type_variable");
  definition(s,"FloatVariableOrigin","struct",tv.id);
  const v=definition(s,"ConstVariableValue","enum",owner.id+"::unify_key");
  definition(s,"ConstVidKey","struct",v.id);
  definition(s,"ConstVariableOrigin","struct",v.id);
  signature(v,"pub struct ConstVariableOrigin{pub span:Span,pub param_def_id:Option<DefId>,}");
  signature(v,"pub(crate) enum ConstVariableValue<'tcx>{Known{value:ty::Const<'tcx>},Unknown{origin:ConstVariableOrigin,universe:ty::UniverseIndex},}");
  signature(tv,"pub struct FloatVariableOrigin{pub span:Span,pub lint_id:Option<HirId>,}");
  signature(tv,"pub struct TypeVariableOrigin{pub span:Span,pub param_def_id:Option<DefId>,}");
  signature(tv,"pub(crate) fn vars_since_snapshot(&mut self,value_count:usize,)->(Range<TyVid>,Vec<TypeVariableOrigin>)");
  signature(tv,"pub(crate) fn probe(&mut self,vid:ty::TyVid)->TypeVariableValue<'tcx>");
  signature(owner.child("region_constraints"),"pub fn vars_since_snapshot<'a>(&'a self,value_count:usize,)->(Range<RegionVid>,Vec<RegionVariableOrigin<'tcx>>)");
  for(const name of ["TypeFolder","TypeFoldable","TypeSuperFoldable"])definition(s,name,"trait","rustc_type_ir::fold");
  definition(s,"TypeVisitableExt","trait","rustc_type_ir::visit");
  definition(s,"Ty","struct","rustc_middle::ty");
  definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  const span=definition(s,"rustc_span::DUMMY_SP","const","rustc_span::span_encoding");
  signature(span,"pub const DUMMY_SP:Span=InlineCtxt::try_new_span(0,0,0).unwrap();");
  const max=s.find(["ConstVid"])?.indexMax;
  need(max,"constant index bound");
  for(const [n,m] of [["TyVid","ty_kind"],["IntVid","ty_kind"],["FloatVid","ty_kind"],
    ["ConstVid","const_kind"],["RegionVid","region_kind"]]){
    const index=definition(s,n,"struct","rustc_type_ir::"+m);
    need(s.find([n])?.indexType,"expected an index type "+n);
    if(n==="IntVid"||n==="FloatVid")need(s.find([n])?.indexMax===max,"uniform index bounds");
    if(n==="IntVid"||n==="FloatVid")signature(index,"fn from_index(i:u32)->"+n+"{"+n+"::from_u32(i)}");
  }
  // Only the endpoints are projected to .vid. The constructor has no
  // effects and the sole other field is zero-sized PhantomData.
  need(v.find(["PhantomData"])?.external==="core::marker::PhantomData","key marker");
  signature(v,"pub(crate) struct ConstVidKey<'tcx>{pub vid:ty::ConstVid,pub phantom:PhantomData<ty::Const<'tcx>>,}");
  signature(v,"fn from_index(i:u32)->Self{ConstVidKey::from(ty::ConstVid::from_u32(i))}");
  signature(v,"fn from(vid:ty::ConstVid)->Self{ConstVidKey{vid,phantom:PhantomData}}");
  const key=s.find(["UnifyKey"]);
  need(key?.kind==="trait"&&key.owner.registry==="ena-0.14.4"&&key.owner.id==="ena::unify"&&
    s.find(["ut","Delegate"])?.owner.id==="ena::unify::backing_vec"&&
    s.find(["sv","UndoLog"])?.owner.id==="ena::snapshot_vec","unification dependencies");
  need(s.macro(["instrument"])?.owner.id==="tracing_attributes"&&s.prelude("Result")&&s.prelude("Vec"),"origin attributes");
  signature(owner,"pub fn deeply_resolve_ignoring_regions<T>(&self,value:T)->T where T:TypeFoldable<TyCtxt<'tcx>>,");
  signature(owner,"pub fn next_ty_var_with_origin(&self,origin:TypeVariableOrigin)->Ty<'tcx>");
  signature(owner,"pub fn next_int_var(&self)->Ty<'tcx>");
  signature(owner,"pub fn next_float_var(&self,span:Span,lint_id:Option<HirId>)->Ty<'tcx>");
  signature(owner,"pub fn next_region_var(&self,origin:RegionVariableOrigin<'tcx>)->ty::Region<'tcx>");
  signature(owner,"pub fn next_const_var_with_origin(&self,origin:ConstVariableOrigin)->ty::Const<'tcx>");
  const resolve=owner.child("resolve");
  need(resolve&&ctx.load(resolve)?.includes("export class DeepResolverIgnoringRegions"),"folded type inputs");
  const types=ctx.relative(resolve,"inputs"),mod=ctx.relative(parent);
  const input=ctx.inputs(s,`import type { Vec, Range } from "@rc2ts/snapshot";
import type { Ty, TyCtxt, TypeFoldable, Const, Region } from "${types}";
import type { InferCtxt as Base, Inner, Regions } from "./@mod";
export type IntVid=number&{readonly id:"IntVid"};
export type FloatVid=number&{readonly id:"FloatVid"};
export type TyVid=number;
export type RegionVid=number;
export type ConstVid=number&{readonly id:"ConstVid"};
export type RegionVariableOrigin<I>={readonly rust_type:"RegionVariableOrigin";readonly value:I};
export type TypeVariableOrigin={span:bigint;param_def_id:number|null};
export type FloatVariableOrigin=readonly [span:bigint,lint_id:number|null];
export type ConstVariableOrigin={span:bigint;param_def_id:number|null};
export type ConstVariableValue<I>={tag:"Known";value:Const<I>}|{tag:"Unknown";origin:ConstVariableOrigin;universe:number};
export type ConstVidKey<I>=number&{readonly id:"ConstVidKey";readonly context?:I};
export type UnifyKey=IntVid|FloatVid|ConstVidKey<unknown>;
export interface UnificationTable<I,T extends UnifyKey>{
    len():number;
    readonly kind:T["id"];
}
export interface Constants<I> extends UnificationTable<I,ConstVidKey<I>>{
    probe_value(vid:ConstVid):ConstVariableValue<I>;
}
interface RegionVars<I> extends Regions<I> {
    vars_since_snapshot(n:number):[Range<RegionVid>,Vec<RegionVariableOrigin<I>>];
}
export interface InferCtxtInner<I> extends Inner<I>{
    unwrap_region_constraints():RegionVars<I>;
    type_variables():{num_vars():number;probe(vid:TyVid):{is_unknown():boolean};vars_since_snapshot(n:number):[Range<TyVid>,Vec<TypeVariableOrigin>]};
    int_unification_table():UnificationTable<I,IntVid>;
    float_unification_table():UnificationTable<I,FloatVid>;
    const_unification_table():Constants<I>;
    float_origin_origin_storage:Vec<FloatVariableOrigin>;
}
export interface InferCtxt<I> extends Base<I>{
    tcx:TyCtxt<I>;
    inner:{borrow_mut():InferCtxtInner<I>;borrow():InferCtxtInner<I>};
    deeply_resolve_ignoring_regions<T extends TypeFoldable<TyCtxt<I>,T>>(value:T):T;
    next_ty_var_with_origin(origin:TypeVariableOrigin):Ty<I>;
    next_int_var():Ty<I>;
    next_float_var(span:bigint,lint_id:number|null):Ty<I>;
    next_region_var(origin:RegionVariableOrigin<I>):Region<I>;
    next_const_var_with_origin(origin:ConstVariableOrigin):Const<I>;
}
`);
  return {types,input,mod,max};
}

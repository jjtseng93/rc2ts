import type {RecordIndex} from "./record-index";
import type {Directives} from "./use";
import {signature} from "./lint-handler";
import {binding} from "./flow-bindings";
import {need} from "./traversal-model";
import {entries,find,inputMethod} from "./query-contract";

function projectionMethods(ctx:RecordIndex){
  const s=ctx.scope,base=binding(s,"InterpCx","struct").owner.parent?.();
  const p=binding(s,"Projectable","trait").owner,place=binding(s,"MPlaceTy","struct").owner;
  const d=base?.child("discriminant"),t=base?.child("traits");
  need(base&&d&&t&&p.parent?.()===base&&place.parent?.()===base,"missing projection owners");
  signature(binding(s,"Machine","trait").owner,"type Provenance:Provenance+Eq+Hash+'static;");
  signature(p,"fn layout(&self)->TyAndLayout<'tcx>;");
  signature(p,"fn to_op<M: Machine<'tcx,Provenance=Prov>>(&self,ecx:&InterpCx<'tcx,M>,)->InterpResult<'tcx,OpTy<'tcx,M::Provenance>>;");
  const cx="impl<'tcx,M:Machine<'tcx>> InterpCx<'tcx,M>";
  const project="impl<'tcx,Prov,M> InterpCx<'tcx,M> where Prov:Provenance,M:Machine<'tcx,Provenance=Prov>,";
  inputMethod(ctx,d,cx,"fn read_discriminant(&self,op:&impl Projectable<'tcx,M::Provenance>,)->InterpResult<'tcx,VariantIdx>");
  inputMethod(ctx,t,cx,"fn unpack_dyn_trait(&self,mplace:&MPlaceTy<'tcx,M::Provenance>,expected_trait:&'tcx ty::List<ty::PolyExistentialPredicate<'tcx>>,)->InterpResult<'tcx,MPlaceTy<'tcx,M::Provenance>>");
  inputMethod(ctx,place,"impl<'tcx,Prov:Provenance> OpTy<'tcx,Prov>","fn assert_mem_place(&self)->MPlaceTy<'tcx,Prov>");
  inputMethod(ctx,p,project,"fn project_to_ptr_in_box<P:Projectable<'tcx,M::Provenance>>(&self,box_:&P,)->InterpResult<'tcx,(P,P)>");
  inputMethod(ctx,p,project,"fn project_field<P:Projectable<'tcx,M::Provenance>>(&self,base:&P,field:FieldIdx,)->InterpResult<'tcx,P>");
  inputMethod(ctx,p,project,"fn project_downcast<P:Projectable<'tcx,M::Provenance>>(&self,base:&P,variant:VariantIdx,)->InterpResult<'tcx,P>");
  inputMethod(ctx,p,project,"fn project_array_fields<'a,P:Projectable<'tcx,M::Provenance>>(&self,base:&'a P,)->InterpResult<'tcx,ArrayIterator<'a,'tcx,M::Provenance,P>>");
  inputMethod(ctx,p,"impl<'a,'tcx,Prov:Provenance,P:Projectable<'tcx,Prov>> ArrayIterator<'a,'tcx,Prov,P>",
    "fn next<M:Machine<'tcx,Provenance=Prov>>(&mut self,ecx:&InterpCx<'tcx,M>,)->InterpResult<'tcx,Option<(u64,P)>>");
}

export function valueInputs(ctx:RecordIndex,d:Directives){
  const s=ctx.scope,names=new Set(["std::num::NonZero","rustc_abi::FieldsShape","rustc_abi::VariantIdx","rustc_abi::Variants",
    "rustc_middle::mir::interpret::InterpResult","rustc_middle::ty","rustc_middle::ty::Ty","tracing::trace",
    ...["InterpCx","MPlaceTy","Machine","Projectable","interp_ok","throw_inval"].map(n=>"super::"+n)]);
  for(const u of d.uses)need(!u.vis&&!u.glob&&!u.extern&&u.local===u.path.at(-1)&&names.delete(u.path.join("::")),"value visitor import");
  need(!names.size&&!d.modules.length,"missing visitor imports");
  projectionMethods(ctx);
  const error=binding(s,"InterpResult","struct").owner;
  need(error===binding(s,"interp_ok","fn").owner&&error===s.macro(["throw_inval"])?.owner,"missing interpreter error type");
  signature(error,"pub fn interp_ok<'tcx,T>(x:T)->InterpResult<'tcx,T>{InterpResult::new(Ok(x))}");
  signature(error,"macro_rules! throw_inval { ($($tt:tt)*)=>{do yeet $crate::err_inval!($($tt)*)}; }");
  signature(error,"macro_rules! err_inval { ($($tt:tt)*)=>{$crate::mir::interpret::InterpErrorKind::InvalidProgram($crate::mir::interpret::InvalidProgramInfo::$($tt)*)}; }");
  signature(error,'TooGeneric=>write!(f,"encountered overly generic constant")');
  const f=binding(s,"FieldsShape","enum"),v=binding(s,"Variants","enum");
  signature(f.owner,"enum FieldsShape<FieldIdx:Idx>{Primitive,Union(NonZero<usize>),Array{stride:Size,count:u64},Arbitrary{offsets:IndexVec<FieldIdx,Size>,in_memory_order:IndexVec<u32,FieldIdx>,},}");
  need(f.owner===v.owner&&[...entries(v).keys()].join(",")==="Empty,Single,Multiple","unexpected variants");
  signature(binding(s,"VariantIdx","struct").owner,"pub struct VariantIdx{const FIRST_VARIANT=0;}");
  const sty=binding(s,"Ty","struct").owner.child("sty");
  need(sty,"missing Ty implementation");
  signature(sty,"pub fn kind(self)->TyKind<'tcx>");
  signature(sty,"pub type TyKind<'tcx> = ir::TyKind<TyCtxt<'tcx>>;");
  signature(find(s,"ty::AdtDef").owner,"pub fn is_box(self)->bool");
  const kinds=find(sty,"ir::TyKind");
  signature(kinds.owner,"Adt(I::AdtDef,I::GenericArgs)");
  signature(kinds.owner,"Dynamic(I::BoundExistentialPredicates,Region<I>)");
  const tags=entries(kinds);
  for(const key of ["Param","Alias","Bound","Placeholder","Infer","Error"])need(tags.get(key)?.tuple,"missing type "+key);
  const other=[...tags.keys()].filter(name=>name!=="Dynamic"&&name!=="Adt").map(name=>JSON.stringify(name)).join("|");
  return ctx.provide(s,"api",`export type OtherKind=${other};
export {trace} from "@rc2ts/flow";
export {usize} from "@rc2ts/compat";
export type VariantIdx=number;
export type InterpResult<tcx,T=void>=T;
export function interp_ok(value:void){return value;}
export const TooGeneric="TooGeneric";
export function throw_inval(detail:typeof TooGeneric):never{throw Error("encountered overly generic constant",{cause:{kind:"InvalidProgram",info:detail}});}

export class NonZero<T extends number>{
    constructor(readonly value:T){
        if(value<=0||!Number.isSafeInteger(value))throw RangeError("expected NonZero<usize>");
    }
}
export const Variants={Empty:"Empty",Single:"Single",Multiple:"Multiple"} as const;
export const FieldsShape={Primitive:"Primitive",Union:"Union",Array:"Array",Arbitrary:"Arbitrary"} as const;
export interface FieldIdx{as_usize():number}
export type Fields=
    |{tag:"Primitive"|"Array"}
    |{tag:"Union";fields:NonZero<number>}
    |{tag:"Arbitrary";in_memory_order:{iter():{copied():Iterable<FieldIdx>}}};
export type Kind={tag:"Dynamic";data:object}|{tag:"Adt";def:{is_box():boolean}}|{tag:OtherKind};
export interface Ty<tcx>{kind():Kind}
export interface Layout<tcx>{
    ty:Ty<tcx>;
    fields:Fields;
    variants:{tag:keyof typeof Variants};
}

// These are the concrete value and context supplied by the visitor's
// implementor. Conversion and projection methods preserve its V type.
export interface Machine<tcx>{readonly Provenance:unknown}
export interface MPlaceTy<tcx,M extends Machine<tcx>,V>{
    readonly layout:Layout<tcx>;
    into():V;
}
export interface OpTy<tcx,M extends Machine<tcx>,V>{assert_mem_place():MPlaceTy<tcx,M,V>}
export interface Projectable<tcx,M extends Machine<tcx>,V>{
    layout():Layout<tcx>;
    to_op(ecx:InterpCx<tcx,M,V>):OpTy<tcx,M,V>;
}
export interface InterpCx<tcx,M extends Machine<tcx>,V>{
    read_discriminant(op:OpTy<tcx,M,V>):VariantIdx;
    unpack_dyn_trait(place:MPlaceTy<tcx,M,V>,data:object):MPlaceTy<tcx,M,V>;
    project_to_ptr_in_box(value:V):[V,V];
    project_field(value:V,index:FieldIdx):V;
    project_array_fields(value:V):{next(ecx:InterpCx<tcx,M,V>):{idx:bigint,field:V}|null};
    project_downcast(value:V,index:VariantIdx):V;
}
`);
}

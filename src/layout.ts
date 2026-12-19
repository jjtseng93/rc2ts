import {LayoutCalculator} from "../output/rustc_abi/src/layout.partial";
import {discr_range_of_repr} from "../output/rustc_middle/src/ty/layout.partial";
import {layout_of_uncached} from "../output/rustc_ty_utils/src/layout.partial";

// The host represents target byte counts as exact integers.
export class Size {
  static get ZERO():Size{return zero;}
  constructor(readonly bytes:number){
    if(!Number.isSafeInteger(bytes)||bytes<0)throw RangeError("LayoutCalculatorError::SizeOverflow");
  }
  bits(){return this.bytes*8;}
  align_to(align:number){return new Size(Math.ceil(this.bytes/align)*align);}
  ok_or(error:string){if(this.bytes>=Number.MAX_SAFE_INTEGER)throw RangeError(error);return this;}
  checked_mul(count:number){return new Size(this.bytes*new Size(count).bytes);}
  checked_add(other:Size){return new Size(this.bytes+other.bytes);}
}
const zero=new Size(0);
export const Align={ONE:1};
export const FieldsShape={
  Array(stride:Size,count:number){return {stride,count,offsets:[] as Size[],in_memory_order:[] as number[]};},
  Arbitrary(offsets:Size[],in_memory_order:number[]){return {stride:Size.ZERO,count:offsets.length,offsets,in_memory_order};}
};
export type LayoutData={multiple?:LayoutData[],variants?:{index:number},max_repr_align:number,backend_repr?:{sized:boolean},uninhabited?:boolean,trivial_abi?:boolean,size:Size,align:number,fields:ReturnType<typeof FieldsShape.Array>,unadjusted_abi_align:number};
export function scalar(bytes:number,align=bytes):LayoutData{
  return {max_repr_align:0,trivial_abi:true,size:new Size(bytes),align,fields:FieldsShape.Arbitrary([],[]),unadjusted_abi_align:align};
}
import {Integer} from "../output/rustc_abi/src/lib.Integer.enum";
import {IntegerImpl} from "../output/rustc_abi/src/lib.partial";
export {Integer};
export const {I8,I32}=Integer;
export enum Signedness {Unsigned,Signed}
export class IntRepr {
  constructor(readonly integer:Integer,readonly sign=Signedness.Unsigned){}
  signedness(){return this.sign;}
}
export class ReprOptions {
  constructor(readonly c=false,readonly align=0,readonly pack=0,readonly int?:IntRepr){
    if(align && pack)throw SyntaxError("packed and aligned");
    for(const n of [align,pack])if(n && (!Number.isInteger(Math.log2(n)) || n<1 || n>2**29))throw RangeError("repr");
  }
  inhibit_struct_field_reordering(){return this.c;}
  static default(){return new ReprOptions();}
}
export class LayoutTy {
  constructor(readonly kind:string,readonly fields:LayoutTy[]=[],readonly count=0,
    readonly options=ReprOptions.default(),readonly cases?:LayoutTy[]){}
  repr(){return this.options;}
  is_raw_ptr(){return this.kind==="RawPtr";}
  is_sized(_tcx:LayoutQuery,_env:number){return this.kind!=="Slice" && this.kind!=="Str";}
  is_enum(){return this.cases!==undefined;}
  is_struct(){return this.kind==="Adt"&&!this.cases;}
  variants():LayoutTy[]{return this.cases??[this];}
  discriminants(_tcx:LayoutQuery){const values:{val:bigint}[]=[];for(let i=0;i<this.variants().length;i++)values.push({val:BigInt(i)});return values;}
}
const target={ptr_sized_integer(){return Integer.I64;},c_enum_min_size:Integer.I32};
export class LayoutQuery {
  private cache=new Map<LayoutTy,LayoutData>();
  constructor(readonly compute:(ty:LayoutTy)=>LayoutData){}
  data_layout(){return target;}
  struct_tail_for_codegen(ty:LayoutTy,_env:number){return ty;}
  mk_layout(layout:LayoutData){return layout;}
  layout_of(ty:LayoutTy):LayoutData{
    let layout=this.cache.get(ty);
    if(!layout)this.cache.set(ty,layout=this.compute(ty));
    return layout;
  }
}
export const StructKind={AlwaysSized:"AlwaysSized",MaybeUnsized:"MaybeUnsized"};
export type StructKind=string|{prefix_size:Size,prefix_align:number};
export function trailing_zeros(n:number){
  let result=0;
  while(n>0 && n%2===0){n/=2;result++;}
  return result;
}
type Slot={i:number,field:LayoutData,key:number};
export const IndexVec={
  sort_by_key(order:Slot[],end:number,key:(field:LayoutData)=>number){
    for(const slot of order)if(slot.i<end)slot.key=key(slot.field);
    order.sort((a,b)=>a.i>=end||b.i>=end?a.i-b.i:b.key-a.key);
  },
  indices(fields:LayoutData[]){
    const order:Slot[]=[];
    for(const field of fields)order.push({field,i:order.length,key:0});
    return order;
  },
  from_elem(value:Size,fields:LayoutData[]){return Array<Size>(fields.length).fill(value);}};
export const Variants={Single(index:number){return {index};}}, VariantIdx={new(index:number){return index;}};
export const cmp={max(a:bigint,b:bigint){return a>b?a:b;}};
function intTy(dl:typeof target,bytes:number){
  if(!bytes)return dl.ptr_sized_integer();
  if(![1,2,4,8,16].includes(bytes))throw RangeError("integer width");
  return Math.log2(bytes) as Integer;
}
export const abi={Integer:{
  fit_unsigned:IntegerImpl.fit_unsigned,fit_signed:IntegerImpl.fit_signed,
  from_attr(_tcx:LayoutQuery,ity:IntRepr){return ity.integer;},
  from_int_ty:intTy,from_uint_ty:intTy,
  discr_range_of_repr(tcx:LayoutQuery,repr:ReprOptions,min:bigint,max:bigint){return discr_range_of_repr(tcx,repr,min,max);}
}};
export class Primitive {
  static get Bool():Primitive{return bool;}
  constructor(readonly integer:Integer,readonly sign:Signedness){}
  size(_dl:typeof target){return new Size(IntegerImpl.size(this.integer));}
}
const bool=new Primitive(I8,Signedness.Unsigned);
export const AddressSpace={ZERO:0};
export function Int(integer:Integer,sign:Signedness){return new Primitive(integer,sign);}
export function Pointer(_space:number){return Int(target.ptr_sized_integer(),Signedness.Unsigned);}
export const WrappingRange={full(size:Size){return {start:0,end:(1n<<BigInt(size.bits()))-1n};}};
type Unit={value:Primitive,valid_range:{start:number,end:number|bigint}};
export const LayoutData={
  is_unsized(layout:LayoutData){return layout.backend_repr?.sized===false;},
  scalar(cx:LayoutCx,unit:Unit){
    return Object.assign(scalar(unit.value.size(cx.data_layout()).bytes),{unit});
  },
  scalar_pair(cx:LayoutCx,a:Unit,b:Unit){
    return cx.calc.layout_of_univariant([LayoutData.scalar(cx,a),LayoutData.scalar(cx,b)],new ReprOptions(true),"AlwaysSized");
  }
};
export function extract_const_value(_cx:LayoutCx,_ty:LayoutTy,count:number){
  return {try_to_target_usize(_tcx:LayoutQuery){return Number.isSafeInteger(count)&&count>=0?count:undefined;}};
}
export const NicheOptimizations={Disabled:0};

// Link the translated layout query to the direct-tag subset. Rust's niche
// optimization and the full target ABI are separate roadmap milestones.
class Calculator extends LayoutCalculator {
  layout_of_struct_or_enum(repr:ReprOptions,variants:LayoutData[][],isEnum:boolean,_niches:number,
    tag:(min:bigint,max:bigint)=>[Integer,Signedness],values:bigint[],sized:boolean){
    if(!sized||!variants.length||variants.some(v=>v.some(f=>f.backend_repr?.sized===false)))throw TypeError("unsized field");
    if(!isEnum)return this.layout_of_univariant(variants[0],repr,"AlwaysSized");
    if(!repr.c&&!repr.int)throw TypeError("enum layout requires repr(C) or integer repr");
    const result=tag(0n,BigInt(values[values.length-1]));
    const bytes=IntegerImpl.size(Number(result[0]));
    let align=bytes;
    if(repr.c)for(const fields of variants)for(const f of fields)align=Math.max(align,f.align);
    const prefix={prefix_size:new Size(bytes),prefix_align:align};
    const multiple:LayoutData[]=[];for(const fields of variants)multiple.push(this.layout_of_univariant(fields,new ReprOptions(true),prefix));
    let size=0;
    for(const v of multiple){size=Math.max(size,v.size.bytes);align=Math.max(align,v.align);}
    const data=scalar(new Size(size).align_to(align).bytes,align);data.multiple=multiple;return data;
  }
}
export class LayoutCx {
  readonly calc=new Calculator();
  readonly typing_env=0;
  readonly query=new LayoutQuery(ty=>layout_of_uncached(this,ty));
  tcx(){return this.query;}
  data_layout(){return target;}
  layout_of(ty:LayoutTy):LayoutData{return this.query.layout_of(ty);}
}

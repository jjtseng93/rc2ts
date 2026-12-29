import {LayoutData} from "../output/rustc_abi/src/layout/simple";
import {Align,Size,Scalar,HasDataLayout,Variants,FieldsShape,BackendRepr,TagEncoding} from "../output/rustc_abi/src/lib.data";
import {WrappingRange} from "../output/rustc_abi/src/wrapping_range";
import {Integer,Primitive,Signedness,TargetDataLayout} from "../output/rustc_abi/src/lib.scalars";
import {Index} from "../src/compat";

class Target implements HasDataLayout{
    data_layout():TargetDataLayout & this{return this as TargetDataLayout & this}
}
const cx=new Target();
const one=Size.from_bytes(1n),four=Size.from_bytes(4n);
class Code{
    constructor(readonly raw:Primitive,readonly width:Size){}
    size(){return this.width}
}
const byte=new Code(Primitive.Int(Integer.I8,Signedness.Unsigned),one);
const int=new Code(Primitive.Int(Integer.I32,Signedness.Signed),four);
class Lane<K extends "Union"|"Initialized">{
    constructor(readonly tag:K,readonly value:Code,readonly valid_range:WrappingRange,readonly align:Align){}
    primitive(){return this.value}
    size(){return this.value.size()}
    valid_range_of(){return this.tag==="Union"?WrappingRange.full(this.size()):this.valid_range}
    default_align(){return this.align}
}
const a=new Lane("Initialized",byte,new WrappingRange(1n,255n),Align.ONE);
const b=new Lane("Initialized",int,new WrappingRange(1n,4294967295n),Align.FOUR);
const c=new Lane("Initialized",int,new WrappingRange(2n,4294967295n),Align.FOUR);
const d=new Lane("Union",int,WrappingRange.full(four),Align.FOUR);
const impl=new LayoutData(new Index<number>(10),new Index<number>(20));
const unit=impl.unit(false),never=impl.never_type();
console.log(unit.trivial_abi,unit.uninhabited,never.uninhabited);
for(const scalar of [a,b,c,d]){
    const layout=impl.scalar(cx,scalar);
    console.log("seed",layout.randomization_seed.inner,layout.largest_niche?.available(cx));
    const p=impl.scalar_pair(cx,a,scalar);
    console.log("pair",p.align.bytes(),p.size.bytes(),p.largest_niche?.offset.bytes(),p.randomization_seed.inner);
}
for(const n of [0,3]){
    const {fields}=impl.uninhabited_variant(2,n);
    if(fields.tag===FieldsShape.Union){const {data}=fields;console.log("union",Boolean(data));}
    else console.log("empty",fields.tag===FieldsShape.Arbitrary);
}
const offsets=[Size.ZERO];
const child={size:one,backend_repr:{tag:BackendRepr.Memory as const,sized:true},field_offsets:offsets,fields_in_memory_order:[0],largest_niche:null,uninhabited:false};
class Multiple{readonly kind=Variants.Multiple as const;tag=a;tag_encoding={tag:TagEncoding.Direct as const};tag_field=0;variants=[child]}
const multiple=new Multiple();
class Parent{align=Align.FOUR;variants=multiple;fields=unit.fields;backend_repr=child.backend_repr;largest_niche=null;uninhabited=false;size=one;max_repr_align=null;unadjusted_abi_align=Align.FOUR;trivial_abi=false;randomization_seed=unit.randomization_seed}
const parent=new Parent()
const variant=impl.for_variant(parent,0);
console.log("cloned",variant.fields.tag===FieldsShape.Arbitrary&&variant.fields.offsets!==offsets);
console.log("variant",variant.align.bytes(),variant.fields.tag===FieldsShape.Arbitrary&&variant.fields.offsets[0].bytes());

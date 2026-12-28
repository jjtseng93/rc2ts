import {eq,BackendRepr,FieldsShape,Variants,type Tags} from "../output/rustc_abi/src/callconv.api";
import {homogeneous_aggregate,type HomogeneousAggregate,type Heterogeneous} from "../output/rustc_abi/src/callconv";
import {Integer,Float,Primitive,Signedness,Size} from "../output/rustc_abi/src/lib.scalars";
import type {Result} from "../src/compat";
class Scalar {
    constructor(readonly p:Primitive){}
    primitive(){return this.p}
}
class Fields{
    constructor(readonly tag:FieldsShape,readonly offsets:Size[]){}
    count(){return this.offsets.length}
    offset(i:number){return this.offsets.at(i)!}
}
class Ty{
    ty_and_layout_field(tree:Tree,cx:typeof cxObj,i:number){const child=tree.children.at(i);if(!(child instanceof Tree))throw RangeError();return child}
    ty_and_layout_for_variant(tree:Tree,cx:typeof cxObj,i:number){const child=tree.values.at(i);if(!(child instanceof Tree))throw RangeError();return child}
}
class Repr {
    readonly tag:BackendRepr;
    readonly data:Scalar;
    readonly element:Scalar;
    readonly sized:boolean;
    constructor(a:BackendRepr,b:Scalar,c=true){this.tag=a;this.data=b;this.element=b;this.sized=c}
}
class Tree{
    readonly align=Align.EIGHT;
    readonly unadjusted_abi_align=Align.FOUR;
    is_sized(){return true}
    is_aggregate(){return true}
    pass_indirectly_in_non_rustic_abis(){return false}
    readonly ty=new Ty();
    constructor(readonly backend_repr:Repr,readonly fields:Fields,readonly size:Size,readonly children:Tree[]=[],readonly variants:Tags={kind:Variants.Empty},readonly values:Tree[]=[],readonly trivial_abi=false){}
    field(cx:typeof cxObj,i:number){return this.ty.ty_and_layout_field(this,cx,i)}
    for_variant(cx:typeof cxObj,i:number){return this.ty.ty_and_layout_for_variant(this,cx,i)}
    is_zst(){return this.size.bytes()===0n}
    homogeneous_aggregate(cx:typeof cxObj):Result<HomogeneousAggregate,Heterogeneous>{return homogeneous_aggregate(this,cx)}
}
const num=new Scalar(Primitive.Int(Integer.I32,Signedness.Signed)),flt=new Scalar(Primitive.Float(Float.F32));
const four=Size.from_bytes(4n),eight=Size.from_bytes(8n);
const empty=new Fields(FieldsShape.Primitive,[]);
const i=new Tree(new Repr(BackendRepr.Scalar,num),empty,four);
const f=new Tree(new Repr(BackendRepr.Scalar,flt),empty,four);
const mem=new Repr(BackendRepr.Memory,num);
function pair(a:Tree,b:Tree){return new Tree(mem,new Fields(FieldsShape.Arbitrary,[Size.ZERO,four]),eight,[a,b]);}
const v=new Tree(new Repr(BackendRepr.SimdVector,num),empty,eight);
const z=new Tree(mem,new Fields(FieldsShape.Array,[]),Size.ZERO);
// The ARM caller receives the real Result, rather than a stand-in accessor.
import {ArmCallConv} from "../output/rustc_target/src/callconv/arm";
import {Align,CanonAbi,type TargetDataLayout,type TyAbiInterface} from "../output/rustc_abi/src/lib.receivers";
import {type ArgAbi,type Uniform} from "../output/rustc_target/src/callconv";
import {CfgAbi,Arch,TargetOptions} from "../output/rustc_target/src/spec/mod.receivers";
const options=new TargetOptions();
options.cfg_abi=CfgAbi.EabiHf;
const dl={obj_size_bound(){return 65536n;}} as TargetDataLayout;
const cxObj={target_spec(){return {options,arch:Arch.Arm,pointer_width:32};},data_layout(){return dl;}};
const cx=cxObj;
type Input=TyAbiInterface<unknown,typeof cx,Input>;
type Arg=ArgAbi<unknown,Input>;
const conv=ArmCallConv.new<unknown,Input,typeof cx>(cx,CanonAbi.C,false);
function armProbe(tree:Tree){
    const layout=tree;
    // As in payload-result, the test supplies only the ArgAbi operations ARM uses.
    // Check the result contract separately, including both opaque brands.
    if(false){
        const result:ReturnType<Arg["layout"]["homogeneous_aggregate"]>=layout.homogeneous_aggregate(cx);
        void result;
        // @ts-expect-error synthetic values cannot replace the source-owned unit error
        const bad:Heterogeneous={};
    }
    const arg={
        layout,make_indirect(){console.log("indirect")},
        cast_to(value:Uniform){
            if(!("total" in value))throw Error("uniform expected");
            const {unit,total}=value;
            const {kind}=unit;
            console.log(typeof kind==="string"?kind:"Vector",total.bytes());
        },
    } as unknown as Arg;
    conv.compute_ret_abi(cx,arg);
}

for(const tree of [pair(f,f),pair(i,f),new Tree(mem,new Fields(FieldsShape.Arbitrary,[Size.ZERO,eight]),Size.from_bytes(16n),[v,v])])armProbe(tree);
const union=new Tree(mem,new Fields(FieldsShape.Union,[Size.ZERO,Size.ZERO]),four,[i,i]);
const seq=new Tree(mem,new Fields(FieldsShape.Array,[Size.ZERO,four]),eight,[f,f]);
const pad=new Tree(mem,new Fields(FieldsShape.Arbitrary,[four]),eight,[i]);
const trailing=new Tree(mem,new Fields(FieldsShape.Arbitrary,[Size.ZERO]),eight,[i]);
const unsized=new Tree(new Repr(BackendRepr.Memory,num,false),empty,four);
const trivial=new Tree(mem,empty,Size.ZERO,[],{kind:Variants.Empty},[],true);
const skipped=new Tree(mem,new Fields(FieldsShape.Arbitrary,[Size.ZERO,Size.ZERO]),four,[trivial,f]);
const tags:Tags={kind:Variants.Multiple,variants:{indices(){return [0,1]}}};
const tagged=new Tree(mem,new Fields(FieldsShape.Arbitrary,[Size.ZERO]),eight,[i],tags,[pad,pad]);
const mismatch=new Tree(mem,new Fields(FieldsShape.Arbitrary,[Size.ZERO]),eight,[i],tags,[pad,pair(f,f)]);
for(const node of [i,f,pair(i,i),pair(f,f),pair(i,f),v,z,pad,union,seq,trailing,unsized,skipped,tagged,mismatch]){
    let r=node.homogeneous_aggregate(cx);
    if(!r.ok){console.log("err");continue}
    const unit=r.value.unit();
    if(unit===null){console.log("empty");continue}
    const {size,kind}=unit;
    if(!(size instanceof Size)||!eq(size,typeof kind==="string"?four:eight))throw Error("register size");
    console.log(typeof kind==="string"?kind:"Vector");
}
for(const failed of [new Tree(mem,empty,four),new Tree(new Repr(BackendRepr.SimdScalableVector,num),empty,eight),
                     new Tree(new Repr(BackendRepr.SimdVector,num),empty,Size.ZERO)]){
    let trapped=false;
    try{failed.homogeneous_aggregate(cx)}catch{trapped=true}
    if(!trapped)throw Error("missing panic");
}

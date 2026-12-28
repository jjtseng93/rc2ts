import {RiscvCallConv,compute_rust_abi_info} from "../output/rustc_target/src/callconv/riscv";
import {ArgAttributes,ArgAbi,FnAbi,CastTarget,Uniform,PassMode,Reg} from "../output/rustc_target/src/callconv";
import {TargetOptions,Arch,LlvmAbi} from "../output/rustc_target/src/spec/mod.receivers";
import {BackendRepr,FieldsShape,Variants,Primitive,Float,Integer,Signedness,TyAbiInterface,Align,Size,CanonAbi,TargetDataLayout} from "../output/rustc_abi/src/lib.receivers";
import {ArrayIter} from "../src/compat";

const options=new TargetOptions();
options.llvm_abiname=LlvmAbi.Lp64d;
const four=Size.from_bytes(4n),eight=Size.from_bytes(8n);
const dl={pointer_size(){return eight}} as TargetDataLayout;
const target={options,arch:Arch.RiscV64,pointer_width:64};
const cx={target_spec(){return target},data_layout(){return dl}};
type Ty=TyAbiInterface<unknown,typeof cx,Ty>;
type Arg=ArgAbi<unknown,Ty>;
class Scalar{
    constructor(readonly value:Primitive){}
    primitive(){return this.value}
}
class Repr{
    constructor(readonly tag:BackendRepr,readonly data:Scalar){}
}
class Fields{
    constructor(readonly tag:FieldsShape,readonly offsets:Size[]){}
    count(){return this.offsets.length}
    offset(i:number){return this.offsets.at(i)!}
    index_by_increasing_offset(){return new ArrayIter(this.offsets.map((_,i)=>i))}
}
class Tree{
    readonly align=Align.FOUR;
    readonly ty="T";
    readonly variants={kind:Variants.Single};
    constructor(readonly backend_repr:Repr,readonly fields:Fields,readonly size:Size,readonly children:Tree[]=[]){}
    is_1zst(){return this.size.bytes()===0n}
    is_zst(){return this.size.bytes()===0n}
    is_transparent(){return true}
    is_sized(){return true}
    is_aggregate(){return this.backend_repr.tag===BackendRepr.Memory}
    pass_indirectly_in_non_rustic_abis(){return false}
    field(c:typeof cx,i:number){
        const field=this.children.at(i);
        if(!(field instanceof Tree))throw RangeError();
        return field
    }
}
class Value{
    readonly mode={PassMode:PassMode.Direct,Direct:ArgAttributes.new()};
    constructor(readonly layout:Tree){}
    cast_to(value:CastTarget|Reg|Uniform){
        if("prefix" in value){
            const r=value.prefix.as_slice()[0];
            console.log(r.kind,value.rest_offset?.bytes(),value.rest.unit.kind);
        }else if("total" in value)console.log("uniform",value.unit.kind,value.total.bytes());
        else console.log("reg",value.kind,value.size.bytes());
    }
    is_ignore(){return false}
    make_indirect(){console.log("indirect")}
    extend_integer_width_to(width:bigint){console.log("extend",width)}
    asArg(){return this as unknown as Arg}
}
const prim=new Fields(FieldsShape.Primitive,[]);
const flt=new Scalar(Primitive.Float(Float.F32)),int=new Scalar(Primitive.Int(Integer.I32,Signedness.Unsigned));
const f=new Tree(new Repr(BackendRepr.Scalar,flt),prim,four);
const i=new Tree(new Repr(BackendRepr.Scalar,int),prim,four);
const mem=new Repr(BackendRepr.Memory,flt);
const pair=(a:Tree,b:Tree)=>new Tree(mem,new Fields(FieldsShape.Arbitrary,[Size.ZERO,four]),eight,[a,b]);
const union=new Tree(mem,new Fields(FieldsShape.Union,[Size.ZERO]),four,[f]);
const array=new Tree(mem,new Fields(FieldsShape.Array,[Size.ZERO,four]),eight,[f]);
const conv=RiscvCallConv.new<Ty,typeof cx>(cx,CanonAbi.C,false);
for(const tree of [f,i,pair(f,i),pair(i,f),pair(f,f),pair(i,i),array,union]){
    const value=new Value(tree);
    conv.compute_ret_abi(cx,value.asArg());
    conv.compute_arg_abi(cx,value.asArg(),false);
    if(value.mode.Direct.arg_ext)console.log("sign",value.mode.Direct.arg_ext.signedness);
}
const arg=new Value(i);
const fn:FnAbi<unknown,Ty>={args:[arg.asArg()],ret:arg.asArg()};
compute_rust_abi_info(cx,fn);
console.log(arg.mode.Direct.arg_ext?.with_assumption);

import {LoongArchCallConv,compute_rust_abi_info as classify} from "../output/rustc_target/src/callconv/loongarch";
const other=LoongArchCallConv.new<Ty,typeof cx>(cx,CanonAbi.C,false);
for(const tree of [f,i,pair(f,i),pair(i,f),pair(f,f),pair(i,i),array,union]){
    const value=new Value(tree);
    other.compute_ret_abi(cx,value.asArg());
    other.compute_arg_abi(cx,value.asArg(),false);
    if(value.mode.Direct.arg_ext)console.log("sign",value.mode.Direct.arg_ext.signedness);
}
classify(cx,fn);
console.log(arg.mode.Direct.arg_ext?.with_assumption);
const scaled=new Value(new Tree(new Repr(BackendRepr.SimdScalableVector,flt),prim,four));
let caught=false;
try{other.compute_ret_abi(cx,scaled.asArg())}catch(e){caught=true}
if(!caught)throw Error("scalable SIMD should panic");
conv.compute_ret_abi(cx,scaled.asArg());

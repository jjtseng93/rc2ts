import {X86_64CallConv} from "../output/rustc_target/src/callconv/x86_64";
import {ArgAttributes,ArgAbi,CastTarget,Uniform,PassMode,Reg} from "../output/rustc_target/src/callconv";
import {TargetOptions,Arch} from "../output/rustc_target/src/spec/mod.receivers";
import {BackendRepr,FieldsShape,Variants,Primitive,Float,Integer,Signedness,TyAbiInterface,Align,Size,CanonAbi,TargetDataLayout} from "../output/rustc_abi/src/lib.receivers";
import {ArrayIter} from "../src/compat";

const options=new TargetOptions();
const four=Size.from_bytes(4n),eight=Size.from_bytes(8n);
const dl={pointer_size(){return eight}} as TargetDataLayout;
const target={options,arch:Arch.X86_64,pointer_width:64};
const cx={target_spec(){return target},data_layout(){return dl}};
type Ty=TyAbiInterface<unknown,typeof cx,Ty>;
type Arg=ArgAbi<unknown,Ty>;
class Scalar{
    constructor(readonly value:Primitive){}
    is_bool(){console.log("bool?");const [kind]=this.value;return kind==="Bool"}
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
    readonly ty={ty_and_layout_for_variant(owner:Tree,c:typeof cx,index:number){return owner.children.at(index)!}};
    variants={kind:Variants.Single,variants:[] as Tree[]};
    constructor(readonly backend_repr:Repr,readonly fields:Fields,readonly size:Size,readonly children:Tree[]=[]){}
    is_1zst(){return this.size.bytes()===0n}
    is_zst(){return this.size.bytes()===0n}
    is_transparent(){return true}
    is_sized(){return true}
    is_x87_f80(){if(this.backend_repr.tag!==BackendRepr.Scalar)return false;const [kind,value]=this.backend_repr.data.value;return kind==="Float"&&value===Float.X87F80}
    complex_float(){return null}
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
            console.log(r?.kind,typeof value.rest.unit.kind==="object"?"vector":value.rest.unit.kind,value.rest.unit.size.bytes());
        }else if("total" in value)console.log("uniform",value.unit.kind,value.total.bytes());
        else console.log("reg",value.kind,value.size.bytes());
    }
    is_ignore(){return false}
    pass_by_stack_offset(){console.log("stack")}
    extend_integer_width_to_without_assuming_extension(width:bigint){console.log("pass",width)}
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

const conv=X86_64CallConv.new<unknown,Ty,typeof cx>(cx,CanonAbi.C,false);
const multi=new Tree(mem,prim,four,[i,f]);
multi.variants={kind:Variants.Multiple,variants:multi.children};
const vector=new Tree(new Repr(BackendRepr.SimdVector,new Scalar(Primitive.Bool)),prim,Size.from_bytes(32n));
const big=new Tree(mem,prim,Size.from_bytes(72n));
const bool=new Tree(new Repr(BackendRepr.Scalar,new Scalar(Primitive.Bool)),prim,Size.from_bytes(1n));
const wide=new Tree(new Repr(BackendRepr.Scalar,new Scalar(Primitive.Float(Float.X87F80))),prim,Size.from_bytes(16n));
for(const tree of [f,i,bool,wide,pair(f,i),pair(i,f),pair(f,f),pair(i,i),union,multi,vector]){
    const value=new Value(tree);
    conv.compute_ret_abi(cx,value.asArg());
    conv.compute_arg_abi(cx,value.asArg(),false);
}
console.log("remaining",conv.int_regs,conv.sse_regs);
const other=X86_64CallConv.new<unknown,Ty,typeof cx>(cx,CanonAbi.C,false);
other.compute_ret_abi(cx,new Value(big).asArg());
other.compute_arg_abi(cx,new Value(big).asArg(),false);

const mixed=new Tree(mem,new Fields(FieldsShape.Arbitrary,[Size.ZERO,eight]),Size.from_bytes(16n),[f,i]);
const vectorWrapper=new Tree(mem,new Fields(FieldsShape.Arbitrary,[Size.ZERO]),vector.size,[vector]);
const conflict=new Tree(mem,new Fields(FieldsShape.Union,[Size.ZERO,Size.ZERO]),wide.size,[wide,f]);
const misaligned=new Tree(mem,new Fields(FieldsShape.Arbitrary,[Size.from_bytes(1n)]),eight,[i]);
for(const tree of [mixed,vectorWrapper,conflict,misaligned])other.compute_arg_abi(cx,new Value(tree).asArg(),false);
for(let j=0;j<5;j++)other.compute_arg_abi(cx,new Value(i).asArg(),false);
other.compute_arg_abi(cx,new Value(mixed).asArg(),false);
console.log("remaining",other.int_regs,other.sse_regs);
options.is_like_darwin=true;
other.compute_ret_abi(cx,new Value(bool).asArg());

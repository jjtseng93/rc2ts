import {Sparc64CallConv} from "../output/rustc_target/src/callconv/sparc64";
import {ArgAttributes,ArgAbi,CastTarget,Uniform,PassMode,Reg} from "../output/rustc_target/src/callconv";
import {TargetOptions,Arch,Os} from "../output/rustc_target/src/spec/mod.receivers";
import {BackendRepr,FieldsShape,Variants,Primitive,Float,Integer,Signedness,TyAbiInterface,Align,Size,CanonAbi,TargetDataLayout,Numeric,RegKind} from "../output/rustc_abi/src/lib.receivers";
import {ArrayIter} from "../src/compat";

const options=new TargetOptions();
options.os=Os.Linux;
const four=Size.from_bytes(4n),eight=Size.from_bytes(8n);
const dl={f16_align:Align.FOUR,f32_align:Align.FOUR,f128_align:Align.EIGHT,f64_align:Align.EIGHT,pointer_size(){return eight}} as TargetDataLayout;
const target={options,arch:Arch.Sparc64,pointer_width:64};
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
    offset(i:number){
        const value=this.offsets.at(i);
        if(!(value instanceof Size))throw RangeError();
        return value;
    }
    index_by_increasing_offset(){return new ArrayIter(this.offsets.map((_,i)=>i))}
}

class Tree{
    align=Align.FOUR;
    readonly ty="T";
    readonly variants={kind:Variants.Single};
    constructor(readonly backend_repr:Repr,readonly fields:Fields,readonly size:Size,readonly first?:Tree,readonly second?:Tree,readonly third?:Tree,readonly component:Component|null=null,readonly indirect=false){}
    is_1zst(){return this.size.bytes()===0n}
    is_zst(){return this.size.bytes()===0n}
    is_transparent(){return true}
    peel_transparent_wrappers_from_non_1zst(){return this}
    complex_number(){return this.component}
    is_sized(){return true}
    is_aggregate(){return this.backend_repr.tag===BackendRepr.Memory}
    pass_indirectly_in_non_rustic_abis(){return this.indirect}
    field(c:typeof cx,i:number){
        const field=i===0?this.first:i===1?this.second:i===2?this.third:undefined;
        if(!(field instanceof Tree))throw RangeError();
        return field
    }
}
class Value{
    readonly mode={PassMode:PassMode.Direct,Direct:ArgAttributes.new()};
    constructor(readonly layout:Tree,readonly ignore=false){}
    cast_to(value:CastTarget|Reg|Uniform){
        if("prefix" in value){
            const r=value.prefix.as_slice()[0];
            console.log("prefix",value.prefix.len(),r?.kind,value.rest.unit.size.bytes(),value.rest.unit.kind,value.rest.total.bytes(),value.attrs.regular[0]);
        }else if("total" in value)console.log("uniform",value.unit.kind,value.total.bytes());
        else console.log("reg",value.kind,value.size.bytes());
    }
    is_ignore(){return this.ignore}
    make_indirect_from_ignore(){console.log("ignored")}
    cast_to_with_attrs(value:Reg|CastTarget,attrs:ArgAttributes){console.log("attr",attrs.regular[0]);this.cast_to(value)}
    cast_to_and_pad_i32(value:CastTarget|Uniform,pad:number){console.log("pad",pad);this.cast_to(value)}
    make_indirect(){console.log("indirect")}
    extend_integer_width_to(width:bigint){console.log("extend",width)}
    asArg(){return this as unknown as Arg}
}
const prim=new Fields(FieldsShape.Primitive,[]);
const flt=new Scalar(Primitive.Float(Float.F32)),int=new Scalar(Primitive.Int(Integer.I16,Signedness.Unsigned));
const f=new Tree(new Repr(BackendRepr.Scalar,flt),prim,four);
const i=new Tree(new Repr(BackendRepr.Scalar,int),prim,four);
const mem=new Repr(BackendRepr.Memory,flt);

const d=new Tree(new Repr(BackendRepr.Scalar,new Scalar(Primitive.Float(Float.F64))),prim,eight);
const z=new Tree(mem,new Fields(FieldsShape.Arbitrary,[]),Size.ZERO);
class Component {
    constructor(readonly tag:typeof Numeric[keyof typeof Numeric],readonly data:Float|[Integer,Signedness]){}
    size(){return four}
    reg_kind(){return this.tag===Numeric.Float?RegKind.Float:RegKind.Integer}
}
const ff=new Component(Numeric.Float,Float.F32);
const ii=new Component(Numeric.Int,[Integer.I16,Signedness.Unsigned]);
const record=(size:number,children:Tree[],offsets:number[],component:Component|null=null)=>
    new Tree(mem,new Fields(FieldsShape.Arbitrary,offsets.map(n=>Size.from_bytes(BigInt(n)))),Size.from_bytes(BigInt(size)),children.at(0),children.at(1),children.at(2),component);
const conv=Sparc64CallConv.new<Ty,typeof cx>(cx,CanonAbi.C,false);
console.log("zst",conv.passes_zsts());
const x=new Tree(new Repr(BackendRepr.Scalar,new Scalar(Primitive.Float(Float.F128))),prim,Size.from_bytes(16n));
for(const tree of [record(16,[x],[0]),record(8,[i,i],[0,4]),record(16,[x],[0]),record(8,[f,f],[0,4],ff),i,f,record(4,[f],[0]),record(16,[f,z,d],[0,4,8]),
    record(8,[i,i],[0,4],ii),record(8,[f,f],[0,4],ff),record(16,[f,f,f],[0,4,8]),
    record(80,[d,d],[0,72]),new Tree(mem,new Fields(FieldsShape.Array,[]),eight),
    new Tree(mem,new Fields(FieldsShape.Union,[Size.ZERO]),eight,d,undefined,undefined),new Tree(mem,new Fields(FieldsShape.Array,[]),eight,undefined,undefined,undefined,null,true)]){
    const value=new Value(tree);
    conv.compute_ret_abi(cx,value.asArg());
    conv.compute_arg_abi(cx,value.asArg(),false);
    if(value.mode.Direct.arg_ext)console.log("sign",value.mode.Direct.arg_ext.signedness);
}
conv.compute_arg_abi(cx,new Value(z,true).asArg(),false);
const aligned=record(16,[x],[0]);
const alignment=Align.from_bytes(16n);
if(!alignment.ok)throw RangeError();
aligned.align=alignment.value;
const padded=Sparc64CallConv.new<Ty,typeof cx>(cx,CanonAbi.C,false);
padded.compute_arg_abi(cx,new Value(i).asArg(),false);
padded.compute_arg_abi(cx,new Value(aligned).asArg(),false);

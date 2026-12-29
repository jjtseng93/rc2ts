import {X86CallConv,X86Options,compute_rust_abi_info,pass_on_x87_floating_point_stack} from "../output/rustc_target/src/callconv/x86";
import {X86Win32CallConv} from "../output/rustc_target/src/callconv/x86_win32";
import {layout_is_noundef} from "../output/rustc_target/src/callconv";
import {X86Call} from "../output/rustc_abi/src/lib.receivers";
import {RustcAbi} from "../output/rustc_target/src/spec/mod.receivers";
import {targetLayout} from "./payload-target";
import {Ok} from "../src/compat";
import {ArgAttributes,ArgAbi,CastTarget,Uniform,PassMode,Reg} from "../output/rustc_target/src/callconv";
import {TargetOptions,Arch} from "../output/rustc_target/src/spec/mod.receivers";
import {BackendRepr,FieldsShape,Variants,Primitive,Float,Integer,Signedness,TyAbiInterface,Align,Size,CanonAbi} from "../output/rustc_abi/src/lib.receivers";
import {ArrayIter} from "../src/compat";

const options=new TargetOptions();
const four=Size.from_bytes(4n),eight=Size.from_bytes(8n);
const dl=targetLayout(()=>four,()=>1n<<31n);
const target={options,arch:Arch.X86,pointer_width:32};
const cx={x86_abi_opt(){return {regparm:2,reg_struct_return:true}},target_spec(){return target},data_layout(){return dl}};
type Ty=TyAbiInterface<unknown,typeof cx,Ty>;
type Arg=ArgAbi<unknown,Ty>;
class Scalar{
    constructor(readonly value:Primitive){}
    is_uninit_valid(){return false}
    size(){return four}
    is_bool(){console.log("bool?");const [kind]=this.value;return kind==="Bool"}
    primitive(){return this.value}
}
class Repr{
    constructor(readonly tag:BackendRepr,readonly data:Scalar,readonly a:Scalar=data,readonly b:Scalar=data){}
}
class Fields{
    get count_(){return BigInt(this.offsets.length)}
    constructor(readonly tag:FieldsShape,readonly offsets:Size[]){}
    count(){return this.offsets.length}
    offset(i:number){return this.offsets.at(i)!}
    index_by_increasing_offset(){return new ArrayIter(this.offsets.map((_,i)=>i))}
}
type LayoutInput=Pick<Arg["layout"],"size"|"align"|"max_repr_align"|"is_1zst"|"is_zst"|"is_sized"|"is_aggregate"|"is_adt"|"is_complex_number"|"is_x87_f80"|"complex_float"|"pass_indirectly_in_non_rustic_abis">;
class Tree implements LayoutInput{
    readonly align=Align.FOUR;
    readonly ty={ty_and_layout_for_variant(owner:Tree,c:typeof cx,index:number){return owner.#children.at(index)!}};
    variants={kind:Variants.Single,variants:[] as Tree[]};
    constructor(readonly backend_repr:Repr,readonly fields:Fields,readonly size:Size,children:Tree[]=[]){this.#children=children}
    readonly #children:Tree[];
    get layout(){return this}
    is_adt(){return false}
    max_repr_align=null;
    is_complex_number(){return false}
    peel_transparent_wrappers_from_non_1zst(){return this}
    homogeneous_aggregate(){
        const [tag]=this.backend_repr.data.primitive();
        const r=tag==="Float"?Reg.f32():Reg.i32();
        return Ok({unit(){return r}})
    }
    is_1zst(){return this.size.bytes()===0n}
    is_zst(){return this.size.bytes()===0n}
    is_transparent(){return true}
    is_sized(){return true}
    is_x87_f80(){if(this.backend_repr.tag!==BackendRepr.Scalar)return false;const [kind,value]=this.backend_repr.data.value;return kind==="Float"&&value===Float.X87F80}
    complex_float(){return null}
    is_aggregate(){return this.backend_repr.tag===BackendRepr.Memory}
    pass_indirectly_in_non_rustic_abis(){return false}
    field(c:typeof cx,i:number):Tree{
        for(let j=0;j<this.#children.length;j++)if(j===i)return this.#children[j]!;
        throw RangeError();
    }
}
function passMode(input:Arg){return input.mode}
type Exercised=Pick<Arg,"cast_to"|"mode"|"make_indirect"|"pass_by_stack_offset"|"is_ignore"|"extend_integer_width_to"|"extend_integer_width_to_without_assuming_extension">;
// Keep the fixture boundary explicit. Other ArgAbi capabilities, e.g.
// amdgpu kernel parameters, are not needed by either tested policy.
type Input=Exercised & {layout:LayoutInput};
class Value implements Input{
    mode:Arg["mode"]={PassMode:PassMode.Direct,Direct:ArgAttributes.new()};
    constructor(readonly layout:Tree){}
    cast_to(value:CastTarget|Reg|Uniform){
        if("prefix" in value){
            const r=value.prefix.as_slice()[0];
            console.log(r?.kind,typeof value.rest.unit.kind==="object"?"vector":value.rest.unit.kind,value.rest.unit.size.bytes());
        }else if("total" in value)console.log("uniform",value.unit.kind,value.total.bytes());
        else console.log("reg",typeof value.kind==="object"?"vector":value.kind,value.size.bytes());
    }
    is_ignore(){return false}
    pass_by_stack_offset(){console.log("stack")}
    extend_integer_width_to_without_assuming_extension(width:bigint){console.log("pass",width)}
    make_indirect(){console.log("indirect")}
    extend_integer_width_to(width:bigint){console.log("extend",width)}
    asArg(){const input:Input=this;return input as Arg}
}
const prim=new Fields(FieldsShape.Primitive,[]);
const flt=new Scalar(Primitive.Float(Float.F32)),int=new Scalar(Primitive.Int(Integer.I32,Signedness.Unsigned));
const f=new Tree(new Repr(BackendRepr.Scalar,flt),prim,four);
const i=new Tree(new Repr(BackendRepr.Scalar,int),prim,four);
const mem=new Repr(BackendRepr.Memory,flt);
const pair=(a:Tree,b:Tree)=>new Tree(mem,new Fields(FieldsShape.Arbitrary,[Size.ZERO,four]),eight,[a,b]);
const ca=CanonAbi.X86(X86Call.Fastcall);
const vector=CanonAbi.X86(X86Call.Vectorcall);
const a=X86CallConv.new<unknown,Ty,typeof cx>(cx,ca,false);
const b=X86Win32CallConv.new<unknown,Ty,typeof cx>(cx,vector,false);
const v=new Value(i).asArg();
a.compute_arg_abi(cx,v,false);
const iv=v.mode;console.log("inreg",a.inregs.free_regs,iv.PassMode===PassMode.Direct&&iv.Direct.regular[0]);
const ret=new Value(f).asArg();
a.compute_ret_abi(cx,ret);
const ir=ret.mode;console.log("x87",ir.PassMode===PassMode.Cast&&ir.cast.pass_via_x87_floating_point_stack);
const single=new Tree(mem,new Fields(FieldsShape.Arbitrary,[Size.ZERO]),four,[f]);
a.compute_ret_abi(cx,new Value(single).asArg());
b.compute_ret_abi(cx,new Value(single).asArg());
b.compute_arg_abi(cx,new Value(f).asArg(),false);
console.log("xmm",b.remaining_xmm_registers);
const p=new Tree(new Repr(BackendRepr.ScalarPair,flt),prim,eight);
const pad=new Tree(mem,new Fields(FieldsShape.Arbitrary,[Size.ZERO,eight]),eight,[f,i]);
for(const item of [f,p,pair(f,i),pad]){
    const value=new Value(item).asArg();
    console.log("cover",layout_is_noundef(value.layout,cx));
    value.mode={PassMode:PassMode.Ignore};
    pass_on_x87_floating_point_stack(cx,value);
    const m=passMode(value);
    if(m.PassMode===PassMode.Cast)console.log("attrs",m.cast.attrs.regular[0]);
}
const reg=X86CallConv.new<unknown,Ty,typeof cx>(cx,CanonAbi.C,false);
console.log("regparm",reg.inregs.free_regs,X86Options.new(cx,CanonAbi.Rust).reg_struct_return);
compute_rust_abi_info(cx,{args:[],ret:new Value(f).asArg()});
compute_rust_abi_info(cx,{args:[],ret:new Value(p).asArg()});
options.rustc_abi=RustcAbi.X86Sse2;
compute_rust_abi_info(cx,{args:[],ret:new Value(f).asArg()});
const invalid=new Value(i).asArg();
invalid.mode={PassMode:PassMode.Pair,Pair:[ArgAttributes.new(),ArgAttributes.new()]};
try{reg.inregs.fill_inregs(cx,invalid)}catch(e){console.log(String(e))}
const zero=new Tree(mem,new Fields(FieldsShape.Array,[]),Size.ZERO);
const array=new Tree(mem,new Fields(FieldsShape.Array,[Size.ZERO]),four,[f]);
console.log("arrays",layout_is_noundef(new Value(zero).asArg().layout,cx),layout_is_noundef(new Value(array).asArg().layout,cx));

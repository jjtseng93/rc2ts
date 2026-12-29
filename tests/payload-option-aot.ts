import {scalarSize} from "./payload-scalar";
import {PowerPCCallConv} from "../output/rustc_target/src/callconv/powerpc";
import type {ArgAbi,CastTarget} from "../output/rustc_target/src/callconv";
import {BackendRepr,CanonAbi,Float,Primitive,Size,type Scalar,type TyAbiInterface} from "../output/rustc_abi/src/lib.receivers";
import {Env,Os,Arch,TargetOptions,RustcAbi} from "../output/rustc_target/src/spec/mod.receivers";
const options=new TargetOptions();
let reads=0;
const cx={target_spec(){reads++;return {options,arch:Arch.PowerPC,pointer_width:32};}};
type Ty=TyAbiInterface<unknown,typeof cx,Ty>;
const log:string[]=[];
function cast(value:CastTarget){
  const reg=value.rest.unit;
  log.push(reg.kind==="Integer"?"C"+reg.size.bytes()+"/"+value.rest.total.bytes():"?");
}
class ProbeScalar {
  readonly tag="Union";
  constructor(readonly value:Primitive){}
  is_bool(){return false}
  is_uninit_valid(){return true}
  size=scalarSize;
  primitive(){return this.value}
}
function input(k:string,n:number){
  const size=Size.from_bytes(BigInt(n));
  const scalar:Scalar=new ProbeScalar(k==="float"?Primitive.Float(Float.F32):k==="small"?Primitive.Float(Float.F16):Primitive.Bool);
  const backend_repr=k==="vector"?{tag:BackendRepr.SimdVector}:
    k==="memory"?{tag:BackendRepr.Memory,sized:true}:
    k==="pair"?{tag:BackendRepr.ScalarPair,a:scalar,b:scalar,b_offset:size}:
    {tag:BackendRepr.Scalar,data:scalar};
  return {
    layout:{
      size,backend_repr,is_complex_number(){return k==="complex";},
      pass_indirectly_in_non_rustic_abis(){return k==="indirect";},is_aggregate(){return k==="aggregate";},
    },
    is_ignore(){return k==="ignore";},make_indirect(){log.push("M");},make_indirect_from_ignore(){log.push("I");},
    extend_integer_width_to(width:bigint){log.push("W"+width);},
    cast_to:cast,cast_to_and_pad_i32(value:CastTarget,pad:number){log.push("P"+pad);cast(value);},
  } as unknown as ArgAbi<unknown,Ty>;
}
function call(which:string,size:number,abi:RustcAbi|null){
  const conv=PowerPCCallConv.new<unknown,Ty,typeof cx>(cx,CanonAbi.C,false);
  if(!conv.passes_zsts())throw Error("missing ZST pass");
  options.rustc_abi=abi;
  reads=0;log.length=0;
  try{
    const arg=input(which,size);
    conv.compute_ret_abi(cx,arg);
    conv.compute_arg_abi(cx,arg,false);
    conv.compute_arg_abi(cx,input("complex",36),false);
    console.log(which,size,abi,log.join(" "),reads);
  }catch(e){
    console.log(String(e).replaceAll("\n"," "));
  }
}
for(const k of ["complex","indirect","aggregate","int","float","small","vector","ignore"]){
  for(const n of [2,4,8,12,32,36])call(k,n,null);
}
options.os=Os.Linux;options.env=Env.Gnu;
call("ignore",0,null);
call("float",8,RustcAbi.PowerPcSpe);
call("int",4,RustcAbi.Softfloat);
call("int",4,RustcAbi.X86Sse2);
call("memory",4,null);
call("pair",4,null);

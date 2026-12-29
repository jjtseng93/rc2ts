import {scalarSize} from "./payload-scalar";
import {AmdGpuCallConv} from "../output/rustc_target/src/callconv/amdgpu";
import type {ArgAbi,Uniform} from "../output/rustc_target/src/callconv";
import {BackendRepr,CanonAbi,Integer,Primitive,Signedness,Size,type AddressSpace,type Scalar,type TyAbiInterface} from "../output/rustc_abi/src/lib.receivers";
import {ArmCall} from "../output/rustc_abi/src/canon_abi.receivers";

const cx={data_layout():never{throw Error("unexpected data layout request");}};
type Ty=TyAbiInterface<unknown,typeof cx,Ty>;
const kernel=AmdGpuCallConv.new<unknown,Ty,typeof cx>(cx,CanonAbi.GpuKernel,false);
const regular=AmdGpuCallConv.new<unknown,Ty,typeof cx>(cx,CanonAbi.C,false);
const other=AmdGpuCallConv.new<unknown,Ty,typeof cx>(cx,CanonAbi.Arm(ArmCall.Aapcs),false);
const primitive=Primitive.Int(Integer.I16,Signedness.Signed);
const scalar:Scalar={
  tag:"Union",value:primitive,
  is_bool(){return false;},
  is_uninit_valid(){return true;},size:scalarSize,
  primitive(){return this.value;},
};

class Fields{
  constructor(readonly n:number){}
  count(){return this.n;}
}
class Tree{
  readonly layout;
  readonly backend_repr;
  constructor(readonly bytes:bigint,readonly depth:number,readonly kind:number,readonly log:string[]){
    const inner=depth>0,size=Size.from_bytes(BigInt(bytes)+(inner&&kind===5?1n:0n));
    this.layout={size,fields:new Fields(kind===6?0:kind===7?2:1)};
    this.backend_repr=inner?{tag:BackendRepr.Memory,sized:true}:
      kind===1?{tag:BackendRepr.SimdVector,element:scalar,count:3}:
      kind===2?{tag:BackendRepr.SimdScalableVector,element:scalar,count:3,number_of_vectors:[1]}:
      kind===3?{tag:BackendRepr.ScalarPair,a:scalar,b:scalar,b_offset:size}:
      {tag:BackendRepr.Scalar,data:scalar};
  }
  is_aggregate(){return this.kind!==4&&this.depth>0;}
  field(context:typeof cx,index:number):Tree{
    if(context!==cx||index!==0||this.depth===0)throw Error("invalid field access");
    this.log.push("F");
    return new Tree(this.bytes,this.depth-1,this.kind,this.log);
  }
}

function run(bytes:bigint,depth:number,kind:number){
  const log:string[]=[];
  const arg={
    layout:new Tree(bytes,depth,kind,log),
    cast_to(value:Uniform){
      const {kind}=value.unit;
      if(typeof kind==="string")log.push("I"+value.unit.size.bytes()+":"+value.total.bytes());
      else if(kind.Vector.hint_vector_elem===primitive)log.push("V"+value.unit.size.bytes()+":"+value.total.bytes());
      else throw Error("lost vector element");
    },
    pass_amdgpu_kernel_arg(space:AddressSpace|null){
      if(!space)throw Error("expected address space");
      const [id]=space;
      log.push("A"+id);
    },
  } as unknown as ArgAbi<unknown,Ty>;
  regular.compute_arg_abi(cx,arg,false);
  other.compute_arg_abi(cx,arg,false);
  kernel.compute_ret_abi(cx,arg);
  if(log.length)throw Error("expected no-op");
  try{kernel.compute_arg_abi(cx,arg,false);}catch(e){log.push(String(e));}
  return log.join("");
}
for(const n of [1n,2n,3n,4n,8n,16n,32n,9_007_199_254_740_993n])
  for(let depth=1;depth<=4;depth++)for(let kind=0;kind<8;kind++)
    console.log(String(n),depth,kind,run(n,depth,kind));

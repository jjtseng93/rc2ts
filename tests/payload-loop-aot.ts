import {scalarSize} from "./payload-scalar";
import {S390XCallConv} from "../output/rustc_target/src/callconv/s390x";
import type {ArgAbi,Reg} from "../output/rustc_target/src/callconv";
import {BackendRepr,CanonAbi,FieldsShape,Float,Primitive,Size,type Scalar,type TyAbiInterface} from "../output/rustc_abi/src/lib.receivers";
import {Env,Os,Arch,TargetOptions} from "../output/rustc_target/src/spec/mod.receivers";

const options=new TargetOptions();
let reads=0;
const cx={
  target_spec(){reads++;return {options,arch:Arch.S390x,pointer_width:64};},
  data_layout():never{throw Error("unused layout");},
};
type Ty=TyAbiInterface<unknown,typeof cx,Ty>;
const call=S390XCallConv.new<unknown,Ty,typeof cx>(cx,CanonAbi.C,false);
if(!call.passes_zsts()||options.env!==Env.Unspecified||options.os!==Os.None)throw Error("incorrect initial options");

class Fields{
  readonly tag;
  constructor(private kind:number){this.tag=kind===1?FieldsShape.Array:FieldsShape.Arbitrary;}
  count(){
    if(this.kind===1)throw Error("array evaluated as a record");
    return this.kind===2?2:1;
  }
  offset(i:number){
    if(i!==0||this.kind<=2&&this.kind!==0)throw Error("invalid offset access");
    return Size.from_bytes(this.kind===3?1n:0n);
  }
}

class Layout{
  readonly fields;
  readonly backend_repr;
  constructor(readonly kind:number,readonly size:Size,readonly depth:number,readonly log:string[]){
    this.fields=new Fields(kind);
    const scalar:Scalar={
      tag:"Union",value:kind===4?Primitive.Bool:Primitive.Float(Float.F32),
      is_bool(){return false;},is_uninit_valid(){return true;},size:scalarSize,
      primitive(){log.push("P");return this.value;},
    };
    this.backend_repr=kind===5?{tag:BackendRepr.SimdVector,count:4,element:scalar}:
      depth?{tag:BackendRepr.Memory,sized:true}:{tag:BackendRepr.Scalar,data:scalar};
  }
  is_sized(){return this.kind!==7;}
  is_aggregate(){return this.kind!==8;}
  pass_indirectly_in_non_rustic_abis(){return this.kind===9;}
  is_complex_number(){return this.kind===10;}
  is_single_vector_element(context:typeof cx,expected:Size){
    if(context!==cx||expected!==this.size)throw Error("wrong vector input");
    return this.kind===6;
  }
  peel_transparent_wrappers_from_non_1zst(context:typeof cx){
    if(context!==cx)throw Error("wrong transparent input");
    this.log.push("T");
    return this;
  }
  field(context:typeof cx,i:number):Layout{
    if(context!==cx||i!==0||!this.depth)throw Error("wrong field");
    this.log.push("F");
    return new Layout(this.kind,this.size,this.depth-1,this.log);
  }
}

function run(kind:number,bytes:bigint,depth:number){
  const log:string[]=[];
  reads=0;
  const arg={
    layout:new Layout(kind,Size.from_bytes(bytes),depth,log),
    is_ignore(){return kind===11;},
    make_indirect(){log.push("M");},
    make_indirect_from_ignore(){log.push("I");},
    extend_integer_width_to(width:bigint){log.push("W"+width);},
    cast_to(reg:Reg){
      const prefix=reg.kind==="Float"?"R":reg.kind==="Integer"?"N":"V";
      log.push(prefix+reg.size.bits());
    },
  } as unknown as ArgAbi<unknown,Ty>;
  call.compute_ret_abi(cx,arg);
  log.push("/");
  call.compute_arg_abi(cx,arg,false);
  console.log(kind,String(bytes),depth,log.join(""),reads);
}

for(let kind=0;kind<11;kind++)for(const bytes of [1n,2n,3n,4n,8n,16n,17n])
  for(const depth of [0,1,3])run(kind,bytes,depth);
for(const os of [Os.Linux,Os.Android,Os.Other("測試🦀")]){
  options.os=os;
  for(const env of [Env.Gnu,Env.Musl,Env.Uclibc,Env.Msvc,Env.Other("🦀")]){
    options.env=env;
    run(11,0n,0);
  }
}

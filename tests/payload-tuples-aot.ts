import {scalarSize} from "./payload-scalar";
import {SparcCallConv} from "../output/rustc_target/src/callconv/sparc";
import {ArgAttribute,ArgAttributes,type ArgAbi,type Reg,type CastTarget} from "../output/rustc_target/src/callconv";
import {BackendRepr,CanonAbi,Float,Integer,Numeric,Primitive,Signedness,Size,
  type RegKind,type Scalar,type TyAbiInterface} from "../output/rustc_abi/src/lib.receivers";

const cx={data_layout():never{throw Error("unexpected data layout request");}};
type Context=typeof cx;
type Ty=TyAbiInterface<unknown,Context,Ty>;
const conv=SparcCallConv.new<unknown,Ty,Context>(cx,CanonAbi.C,false);
if(!conv.passes_zsts())throw Error("incorrect ZST policy");

function run(kind:number,flags:number,bytes:bigint){
  const log:string[]=[];
  const size=Size.from_bytes(bytes);
  const isInt=kind<5;
  const word=[Integer.I8,Integer.I16,Integer.I32,Integer.I64,Integer.I128][kind];
  const float=[Float.F16,Float.F16B,Float.F32,Float.F64,Float.X87F80,Float.F128,Float.PpcF128][kind-5];
  const n=[1n,2n,4n,8n,16n,2n,2n,4n,8n,10n,16n,16n][kind];
  const methods={
    reg_kind():RegKind{log.push("K");return isInt?"Integer":float===Float.PpcF128?"PpcF128":"Float";},
    size(){log.push("Z");return Size.from_bytes(n);},
  };
  const component:Numeric|null=isInt?
    {reg_kind:methods.reg_kind,size:methods.size,tag:Numeric.Int,data:[word,flags&8?Signedness.Unsigned:Signedness.Signed]}:
    kind<12?{reg_kind:methods.reg_kind,size:methods.size,tag:Numeric.Float,data:float}:null;
  const primitive=kind===12?Primitive.Float(Float.F128):kind===13?Primitive.Float(Float.F64):
    Primitive.Int(Integer.I128,Signedness.Signed);
  const scalar:Scalar={
    tag:"Union",value:primitive,
    is_bool(){return false;},
    is_uninit_valid(){return true;},size:scalarSize,
    primitive(){log.push("P");return this.value;},
  };
  const layout={
    size,backend_repr:kind===15?{tag:BackendRepr.Memory,sized:true}:{tag:BackendRepr.Scalar,data:scalar},
    is_aggregate(){log.push("A");return !!(flags&8);},
    is_sized(){log.push("S");return !(flags&2);},
    pass_indirectly_in_non_rustic_abis(context:Context){
      if(context!==cx)throw Error("wrong indirect context");
      log.push("D");return !!(flags&4);
    },
    complex_number(context:Context){
      if(context!==cx)throw Error("wrong component context");
      log.push("C");return component;
    },
  };
  const arg={
    layout,is_ignore(){log.push("I");return !!(flags&1);},
    make_indirect(){log.push("M");},
    make_indirect_from_ignore(){log.push("F");},
    extend_integer_width_to(bits:bigint){log.push("W"+bits);},
    cast_to(value:Reg|CastTarget){
      if("rest" in value){
        const {prefix,attrs,rest}=value;
        if(prefix.len()>1||prefix.capacity()!==8||rest.is_consecutive||
           prefix.len()===1&&prefix.as_slice()[0]!==rest.unit)throw Error("invalid register pair");
        const [bits]=attrs.regular;
        log.push("T"+prefix.len()+":"+rest.unit.kind+":"+rest.unit.size.bytes()+":"+rest.total.bytes()+":"+bits);
      }else log.push("R"+value.kind+":"+value.size.bytes());
    },
  } as unknown as ArgAbi<unknown,Ty>;
  conv.compute_ret_abi(cx,arg);
  log.push("/");
  conv.compute_arg_abi(cx,arg,false);
  return log.join("");
}

const attrs=ArgAttributes.new(),next=ArgAttributes.new();
const same=attrs.set(ArgAttribute.CapturesAddress).set(ArgAttribute.InReg).set(ArgAttribute.NoFree);
console.log(same===attrs,attrs.regular[0],next.regular[0],ArgAttribute.CapturesAddress[0]);
for(const n of [0n,1n,1n<<60n,1n<<63n]){
  try{console.log(String(Size.mul(2n,Size.from_bytes(n)).bytes()));}catch(e){console.log(String(e));}
}
for(const bytes of [1n,20n,9_007_199_254_740_993n])
  for(let kind=0;kind<16;kind++)for(let flags=0;flags<16;flags++)
    console.log(String(bytes),kind,flags,run(kind,flags,bytes));

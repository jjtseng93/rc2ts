import {scalarSize} from "./payload-scalar";
import {X86Win64CallConv} from "../output/rustc_target/src/callconv/x86_win64";
import {Reg,type ArgAbi} from "../output/rustc_target/src/callconv";
import {BackendRepr,Integer,Float,Primitive,Signedness,Size,type Scalar,CanonAbi,type TyAbiInterface} from "../output/rustc_abi/src/lib.receivers";
import {Arch,TargetOptions,RustcAbi,type HasTargetSpec} from "../output/rustc_target/src/spec/mod.receivers";

type Ty=TyAbiInterface<unknown,HasTargetSpec,Ty>;

function run(flags:number,choice:number,bytes:bigint){
  const log:string[]=[];
  const options=new TargetOptions();
  options.rustc_abi=flags&4?RustcAbi.Softfloat:flags&8?RustcAbi.X86Sse2:null;
  const cx={target_spec(){log.push("T");return {options,arch:Arch.X86_64,pointer_width:64};}};
  const cc=X86Win64CallConv.new<unknown,Ty,HasTargetSpec>(cx,CanonAbi.C,false);
  if(!cc.passes_zsts())throw Error("ignored ZST policy");

  // Integer.I128 and Float.X87F80 deliberately have the same ordinal.
  const primitive=choice===6?Primitive.Int(Integer.I64,Signedness.Unsigned):
    choice===7?Primitive.Float(Float.X87F80):Primitive.Int(Integer.I128,Signedness.Signed);
  const scalar:Scalar={
    tag:"Union",value:primitive,
    is_bool(){return false;},
    is_uninit_valid(){return true;},size:scalarSize,
    primitive(){log.push("V");return this.value;},
  };
  const size=Size.from_bytes(bytes);
  const repr=choice===0||choice===1?{tag:BackendRepr.Memory,sized:choice===1}:
    choice===2?{tag:BackendRepr.ScalarPair,a:scalar,b:scalar,b_offset:size}:
    choice===3?{tag:BackendRepr.SimdVector,element:scalar,count:7}:
    choice===4?{tag:BackendRepr.SimdScalableVector,element:scalar,count:3,number_of_vectors:2}:
    {tag:BackendRepr.Scalar,data:scalar};
  const layout={
    size,backend_repr:repr,
    pass_indirectly_in_non_rustic_abis(ctx:HasTargetSpec){
      if(ctx!==cx)throw Error("wrong context");
      log.push("P");return !!(flags&2);
    }
  };
  const value={
    layout,
    is_ignore(){log.push("I");return !!(flags&1);},
    make_indirect(){log.push("M");},
    make_indirect_from_ignore(){log.push("F");},
    extend_integer_width_to(width:bigint){log.push("W"+width);},
    cast_to(reg:Reg){
      const width=reg.size.bits();
      if(reg.kind==="Integer")log.push("R"+width);
      else if(typeof reg.kind==="object"){
        if(!Bun.deepEquals(reg.kind,{Vector:{hint_vector_elem:Primitive.Int(Integer.I8,Signedness.Signed)}}))throw Error("wrong hint");
        log.push("X"+width);
      }else throw Error("unexpected register");
    },
  } as unknown as ArgAbi<unknown,Ty>;
  try{cc.compute_ret_abi(cx,value);}
  catch(e){log.push(String(e));}
  log.push("/");
  try{cc.compute_arg_abi(cx,value,false);}
  catch(e){log.push(String(e));}
  return log.join("");
}

for(let flags=0;flags<12;flags++)
  for(let kind=0;kind<8;kind++)
    for(const width of [1n,2n,3n,4n,8n,9n,16n,9_007_199_254_740_993n])
      console.log(flags,kind,String(width),run(flags,kind,width));

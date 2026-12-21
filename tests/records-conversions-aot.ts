import {CSkyCallConv} from "../output/rustc_target/src/callconv/csky";
import {Reg,Uniform,type ArgAbi} from "../output/rustc_target/src/callconv";
import {Size} from "../output/rustc_abi/src/lib.receivers";
import type {TyAbiInterface} from "../output/rustc_abi/src/layout/ty.receivers";
import type {CanonAbi} from "../output/rustc_abi/src/canon_abi.types";

const cx={name:"🦀"};
type C=typeof cx;
type Ty=TyAbiInterface<unknown,C>;
const cc=CSkyCallConv.new<unknown,Ty,C>(cx,0 as unknown as CanonAbi,false);
const regs=[Reg.i8(),Reg.i16(),Reg.i32(),Reg.i64(),Reg.i128(),Reg.f16(),Reg.f32(),Reg.f64(),Reg.x87_f80(),Reg.f128(),Reg.opaque_vector(Size.from_bits(256))];
for(const v of regs){
  const one=Uniform.from(v),many=Uniform.consecutive(v,Size.from_bytes(17));
  console.log(JSON.stringify(v.kind),String(v.size.bits()),String(one.total.bits()),one.is_consecutive,many.is_consecutive);
}

function run(flags:number,bytes:bigint){
  const log:string[]=[];
  const amount=Size.from_bytes(bytes);
  const layout={
    size:amount,
    is_sized(){log.push("S");return !!(flags&1);},
    is_aggregate(){log.push("A");return !!(flags&2);},
    pass_indirectly_in_non_rustic_abis(where:C){
      if(where!==cx)throw Error("changed context");
      log.push("P");return !!(flags&4);
    },
  };
  const arg={
    layout,
    make_indirect(){log.push("M");},
    cast_to(value:Reg|Uniform){
      if("unit" in value){
        if(value.total!==amount||value.is_consecutive)throw Error("invalid grouping");
        log.push("U"+value.unit.size.bits());
      }else log.push("R"+value.size.bits());
    },
    extend_integer_width_to(width:bigint){log.push("W"+width);},
  } as unknown as ArgAbi<unknown,Ty>;
  cc.compute_ret_abi(cx,arg);
  log.push("/");
  cc.compute_arg_abi(cx,arg,false);
  return log.join("");
}
for(let i=0;i<8;i++)for(const bytes of [0n,1n,3n,4n,5n,7n,8n,9n,16n,1n<<55n])
  console.log(cx.name,i,String(bytes),run(i,bytes));

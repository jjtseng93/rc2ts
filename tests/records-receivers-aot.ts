import {AvrCallConv} from "../output/rustc_target/src/callconv/avr";
import {M64KCallConv} from "../output/rustc_target/src/callconv/m68k";
import {MSP430CallConv} from "../output/rustc_target/src/callconv/msp430";
import type {ArgAbi,ComputeCallConv} from "../output/rustc_target/src/callconv";
import type {TyAbiInterface} from "../output/rustc_abi/src/layout/ty.receivers";
import type {CanonAbi} from "../output/rustc_abi/src/canon_abi.types";
import {CanonAbi as Abi} from "../output/rustc_abi/src/canon_abi.records.Target";

const cx={label:"測試 🦀"};
type Context=typeof cx;
type Ty=TyAbiInterface<unknown,Context>;
type Conv=ComputeCallConv<unknown,Ty,Context>;
const abi=Abi.C as unknown as CanonAbi;
const avr=AvrCallConv.new<unknown,Ty,Context>(cx,abi,false);
const m68k=M64KCallConv.new<unknown,Ty,Context>(cx,abi,false);
const msp=MSP430CallConv.new<unknown,Ty,Context>(cx,abi,true);

// The providers are instrumentation. Only the translated consumers make
// decisions. Log all reads and writes so an extra call fails the test.
function exercise(cc:Conv,flags:number,width:bigint){
  const log:string[]=[];
  const size={bits(){log.push("B");return width;}};
  const layout={
    size,
    is_aggregate(){log.push("A");return !!(flags&1);},
    is_sized(){log.push("S");return !!(flags&2);},
    pass_indirectly_in_non_rustic_abis(context:Context){
      if(context!==cx)throw Error("changed context");
      log.push("P");
      return !!(flags&4);
    },
  };
  const value={
    layout,
    is_ignore(){log.push("I");return !!(flags&8);},
    make_indirect(){log.push("M");},
    extend_integer_width_to(n:bigint){log.push(typeof n==="bigint"?"W"+n:"wrong integer type");},
    pass_by_stack_offset(align:unknown){log.push(align===null?"K":"wrong option");},
  } as unknown as ArgAbi<unknown,Ty>;
  cc.compute_ret_abi(cx,value);
  log.push("/");
  cc.compute_arg_abi(cx,value,!!(flags&16));
  return log.join("");
}

console.log(cx.label,avr.passes_zsts(),m68k.passes_zsts(),msp.passes_zsts());
for(let flags=0;flags<32;flags++){
  for(const width of [0n,8n,31n,32n,33n,64n,9_007_199_254_740_993n]){
    console.log(flags,String(width),exercise(avr,flags,width),exercise(m68k,flags,width),exercise(msp,flags,width));
  }
}

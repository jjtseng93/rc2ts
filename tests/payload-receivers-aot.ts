import {BpfCallConv,compute_rust_abi_info} from "../output/rustc_target/src/callconv/bpf";
import {Reg,Uniform,CastTarget,type ArgAbi} from "../output/rustc_target/src/callconv";
import {Size} from "../output/rustc_abi/src/lib.receivers";
import type {TyAbiInterface} from "../output/rustc_abi/src/layout/ty.receivers";
import type {CanonAbi} from "../output/rustc_abi/src/canon_abi.types";

const cx={name:"🦀"};
type C=typeof cx;
type Ty=TyAbiInterface<unknown,C>;
const cc=BpfCallConv.new<unknown,Ty,C>(cx,0 as unknown as CanonAbi,false);

// Use a real non-default conversion and make sure each Default::default()
// constructs its own bounded container.
const uniform=Uniform.consecutive(Reg.f32(),Size.from_bytes(51));
const first=CastTarget.from(uniform),second=CastTarget.from(uniform);
const prefix=Reg.i16();
first.prefix.push(prefix);
// Bind the concrete Size at the call boundary, both before and after
// crossing the generic ArrayVec. A lost width must fail this probe.
function assertWidth(size:Size,expected:bigint){
  if(!(size instanceof Size)||size.bits()!==expected)throw Error("unexpected register width");
}
assertWidth(prefix.size,16n);
assertWidth(first.prefix.as_slice()[0].size,16n);
console.log(cx.name,String(first.rest.total.bytes()),first.rest.unit.kind,first.rest.is_consecutive,
  first.prefix.capacity(),first.prefix.len(),first.prefix.as_slice()[0]===prefix,second.prefix.is_empty());

function run(flags:number,bits:bigint){
  const log:string[]=[];
  const size={bits(){log.push("B");return bits;}};
  const layout={
    size,
    is_sized(){log.push("S");return !!(flags&1);},
    is_aggregate(){log.push("A");return !!(flags&2);},
    pass_indirectly_in_non_rustic_abis(where:C){
      if(where!==cx)throw Error("changed context");
      log.push("P");return !!(flags&4);
    },
  };
  const arg={
    layout,
    is_ignore(){log.push("I");return !!(flags&8);},
    make_indirect(){log.push("M");},
    extend_integer_width_to(width:bigint){log.push("W"+width);},
    cast_to(value:Reg|Uniform|CastTarget){
      if("rest" in value){
        const {attrs,prefix,rest}=value;
        if(prefix.capacity()!==8||prefix.len()!==0||value.rest_offset!==null||value.pass_via_x87_floating_point_stack||
           rest.is_consecutive||rest.unit.kind!=="Integer"||attrs.regular[0]!==0||attrs.arg_ext!==null||
           attrs.pointee_align!==null||attrs.pointee_size.bytes()!==0n)throw Error("invalid cast target");
        log.push("T"+rest.unit.size.bits()+":"+rest.total.bytes());
      }else{
        if(!("kind" in value)||value.kind!=="Integer"||value.size!==size)throw Error("invalid register");
        log.push("R");
      }
    },
  } as unknown as ArgAbi<unknown,Ty>;
  cc.compute_ret_abi(cx,arg);
  log.push("/");
  cc.compute_arg_abi(cx,arg,false);
  log.push("/");
  compute_rust_abi_info({ret:arg});
  return log.join("");
}
for(let flags=0;flags<16;flags++)
  for(const width of [0n,1n,32n,64n,65n,127n,128n,129n,18_446_744_073_709_551_615n])
    console.log(flags,String(width),run(flags,width));

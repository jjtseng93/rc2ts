import {DebugStrictAdd,DebugStrictSub} from "../output/rustc_serialize/src/int_overflow";
import type {Ty} from "../src/host-trait-ops";
const types:Ty[]=["u8","u16","u32","u64","u128","usize","i8","i16","i32","i64","i128","isize"];
for(const ty of types){
  const add=DebugStrictAdd(ty),sub=DebugStrictSub(ty);
  const x=add.debug_strict_add(123n,4n);
  console.log(ty,x.toString(),sub.debug_strict_sub(x,4n).toString());
}

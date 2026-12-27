import {U128,U64,U32,AsRef_str,Display,deref} from "../output/rustc_data_structures/src/base_n";
import {Ok,Err} from "../src/compat";
import {u128,u64,u32} from "../src/std-radix";

const max=new U128(u128.MAX);
const decimal=deref(max.to_base(10));
if(decimal!=="340282366920938463463374607431768211455")throw Error("u128 loss");
const max64=new U64(u64.MAX).to_base(64);
if(AsRef_str.as_ref(max64)!=="f$$$$$$$$$$")throw Error("non-alphanumeric digits");
const binary=new U128(32n).to_base_fixed_len(2);
if(deref(binary)!=="0".repeat(122)+"100000")throw Error("binary width");
if(deref(new U32(u32.MAX).to_base(16))!=="ffffffff")throw Error("hex");
let text="";
const ok=Display.fmt(max64,{write_str(value){text=deref(value);return Ok(undefined);}});
if(!ok.ok||text!=="f$$$$$$$$$$")throw Error("display");
const error=Error("🦀");
const fail=Display.fmt(binary,{write_str(){return Err(error);}});
if(fail.ok||fail.error!==error)throw Error("format error");
console.log(decimal,text);

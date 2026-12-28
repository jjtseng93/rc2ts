import {Pu128,impl,implS,implD} from "../output/rustc_data_structures/src/packed";
import {Fingerprint,impl as pair} from "../output/rustc_data_structures/src/fingerprint";
import {Hash64} from "../output/rustc_hashes/src/lib";
import type {fmt} from "../src/host-api";

class Trace{
  bytes=0n;
  writes:bigint[]=[];
  text="";
  write_str(s:string):fmt.Result{this.text+=s;return {ok:true,value:undefined};}
  write_u128(n:bigint){this.writes.push(n);}
  write_u64(n:bigint){this.writes.push(n);}
  emit_u128(n:bigint){this.bytes=n;}
  read_u128(){return this.bytes;}
}
const h=new Trace();
const fp=Fingerprint.new(Hash64.new(5n),7n),value=Fingerprint.as_u128(fp);
const x=impl.Fromu128_forPu128.from_(value);
implS<Trace>().encode(x,h);
const y=implD<Trace>().decode(h);
console.log(y instanceof Pu128,impl.FromPu128_foru128.from(y)===value);
console.log(impl.PartialEq_u128_forPu128.eq(y,value),impl.PartialOrd_u128_forPu128.partial_cmp(y,value+1n));
impl.fmt.Display_forPu128.fmt(x,h);
h.write_str(" ");
impl.fmt.UpperHex_forPu128.fmt_(new Pu128(0xfffen),h);
console.log(h.text);
pair.StableHash_forFingerprint.stable_hash(fp,{},h);
impl.StableHash_forPu128.stable_hash_(y,{},h);
console.log(h.writes.join(","));

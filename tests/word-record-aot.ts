import {impl,Hash64,Hash128} from "../output/rustc_hashes/src/lib";
import type {fmt} from "../src/host-api";
class F {
 options={sign_plus:true,alternate:true,width:19,fill:"🌱",align:"center" as const};
 text="";
 write_str(s:string):fmt.Result{ this.text+=s;return {ok:true,value:undefined} }
}
class H {
 word=0n;
 write_u64(n:bigint){this.word=n;}
}
const a=Hash64.new(72n),t=Hash64.ZERO;
impl.BitXorAssign_forHash64.bitxor_assign(t,55n);
const r=Hash64.wrapping_add(a,t);
const f=new F(),h=new H();
const data=new impl.FromStableHash_forHash64.Hash([40n,50n]);
const x=impl.FromStableHash_forHash64.from(data),y=impl.FromStableHash_forHash128.from(data);
const z=Hash128.wrapping_add(y,Hash128.new(77n));
impl.std.hash.Hash_forHash128.hash(z,h);
impl.fmt.Debug_forHash64(x,f);
impl.fmt.Debug_forHash128(y,f);
impl.fmt.LowerHex_forHash64(r,f);
impl.fmt.LowerHex_forHash128(z,f);
console.log(Hash64.as_u64(r),Hash128.as_u128(z),h.word,f.text);

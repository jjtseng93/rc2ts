import {impl,Fingerprint as F} from "../output/rustc_data_structures/src/fingerprint";
import {Hash64,impl as hashes} from "../output/rustc_hashes/src/lib";
import {Unhasher} from "../output/rustc_data_structures/src/unhash";
import {Bytes,type fmt} from "../src/host-api";

class Trace {
  text="";
  writes:bigint[]=[];
  bytes=Bytes.zero(21n);
  write_str(s:string):fmt.Result{this.text+=s;return {ok:true,value:undefined};}
  write_u64(n:bigint){this.writes.push(n);}
  emit_raw_bytes(s:Bytes){this.bytes.slice(3n,19n).set([...s.data.subarray(s.start,s.end)]);}
  read_raw_bytes(len:bigint){return this.bytes.slice(3n,3n+len);}
}
const h=new Trace(),u=Unhasher.default();
const input=new impl.FromStableHash_forFingerprint.Hash([5n,7n]);
const x=impl.FromStableHash_forFingerprint.from(input);
const y=F.new(Hash64.new(11n),13n);
const c=F.combine(x,y);
const pair=F.split(c);
const z=F.combine_commutative(c,F.new(pair[0],pair[1]));
impl.Hash_forFingerprint(x,impl.specialized(u));
impl.Hash_forFingerprint(x,impl.generic(h));
impl.StableHash_forFingerprint.stable_hash(z,{},h);
impl.Display_forFingerprint(z,h);
impl.Encodable_forFingerprint(y,h);
const p=impl.Decodable_forPackedFingerprint(h);
impl.Display_forPackedFingerprint(p,h);
const q=impl.FromFingerprint_forPackedFingerprint(z);
impl.Encodable_forPackedFingerprint(q,h);
const r=impl.Decodable_forFingerprint(h);
const t=impl.FromPackedFingerprint_forFingerprint(p);
const w=hashes.FromStableHash_forHash64.from(input);
console.log(h.text,h.writes.join(","),u.finish(),F.to_hex(t),Hash64.as_u64(F.to_smaller_hash(r)),Hash64.as_u64(w),F.as_u128(r),F.as_u128(F.ZERO));

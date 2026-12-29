import {ExternAbi,cmp,eq,partial_cmp,is_fn_trait_compatible,is_rustic_abi,supports_c_variadic,
  supports_guaranteed_tail_call,full_string,name,fmt,hash,stable_hash,FALLBACK,all_names} from "../output/rustc_abi/src/extern_abi";
import {Writer} from "../output/rustc_abi/src/extern_abi.api";
import {ExternAbi as Lookup} from "../output/rustc_abi/src/extern_abi.lookup";
const w={write(b:Uint8Array){console.log(b.length)},write_u8(b:number){console.log(b)},write_u32(b:number){console.log(b)}};
hash(FALLBACK,w);
stable_hash(FALLBACK,{stable_hash_controls(){return {}}},w);
console.log(all_names().join("|"));
for(const v of ExternAbi.ALL_VARIANTS){
  const text=name(v);
  if(!ExternAbi.from_str(text).is_ok()||Lookup.from_str(text).unwrap().as_str()!==text)throw Error(text);
  console.log(text,v.as_packed(),eq(v,ExternAbi.from_packed(v.as_packed())),cmp(v,FALLBACK),partial_cmp(v,FALLBACK),
    is_rustic_abi(v),is_fn_trait_compatible(v),supports_guaranteed_tail_call(v),supports_c_variadic(v),full_string(v).tag);
}
const writer=new Writer();
console.log(fmt(FALLBACK,writer).ok,writer.out);

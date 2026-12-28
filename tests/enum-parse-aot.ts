import {ExternAbi,cmp,partial_cmp,eq} from "../output/rustc_abi/src/extern_abi.lookup";
import {AbiFromStrErr} from "../output/rustc_abi/src/lib.AbiFromStrErr.enum";
import {str} from "../src/collection-parse";
import "../output/rustc_abi/src/extern_abi/tests";

for(const v of ExternAbi.ALL_VARIANTS){
  const name=v.as_str(),result=ExternAbi.from_str(name);
  if(!result.is_ok()||!eq(v,result.unwrap())||cmp(v,v)!==0||partial_cmp(v,v)!==0)throw Error("round trip");
  console.log(name);
}
for(const text of ["c-unwind","🦀","C\u0000"]){
  const result=ExternAbi.from_str(text);
  if(result.is_ok()||result.error!==AbiFromStrErr.Unknown)throw Error("invalid ABI");
}
if(str.cmp("\uE000","🦀")>=0||str.cmp("👩🏾‍💻","👩🏾")<=0)throw Error("expected byte ordering");

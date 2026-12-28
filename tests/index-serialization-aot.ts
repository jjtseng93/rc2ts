import {CrateNum,DefId,Span,ThreadLocalIndex,Ty} from "../output/rustc_public/src/lib.indices";
import {MirConstId,TyConstId,VariantIdx} from "../output/rustc_public/src/ty.indices";
import {Layout} from "../output/rustc_public/src/abi.indices";
import {AllocId} from "../output/rustc_public/src/mir/alloc.indices";
import {InstanceDef} from "../output/rustc_public/src/mir/mono.indices";
import {serde_json} from "../src/index-serializer";

export function verify(){
  const max=18446744073709551615n;
  if(serde_json.to_string(CrateNum.make(max,ThreadLocalIndex)).unwrap()!==String(max))throw Error("unsigned JSON");
  for(const id of [DefId,Layout,AllocId,Ty,TyConstId,MirConstId,Span,VariantIdx,InstanceDef]){
    for(const n of [0,57,Number.MAX_SAFE_INTEGER,9007199254740993n,max]){
      const value=id.to_val(n);
      if(id.to_index(value)!==n||serde_json.to_string(value).unwrap()!==String(n))throw Error("index round trip");
    }
  }
}
if(import.meta.main)verify();

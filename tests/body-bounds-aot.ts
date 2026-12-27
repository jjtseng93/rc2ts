import {Option} from "../src/collections";
import {StableHash_for_OwnerNodes as Nodes,StableHash_for_AttributeMap as Attributes,
  StableHash_for_OwnerInfo as Info} from "../output/rustc_hir/src/stable_hash_impls";
import type {StableHashCtxt,StableSipHasher128,StableHash,OwnerNodes,AttributeMap,OwnerInfo,Fingerprint} from "../output/rustc_hir/src/@stable_hash_impls";
const nodes:StableHash<OwnerNodes<"a">>=Nodes;
const attributes:StableHash<AttributeMap<"a">>=Attributes;
const info:StableHash<OwnerInfo<"a">>=Info;
const context={} as StableHashCtxt,hasher={} as StableSipHasher128;
let calls="";
class Hash {
  constructor(readonly label:string){}
  stable_hash<H extends StableHashCtxt>(h:H,out:StableSipHasher128){
    if(h!==context||out!==hasher)throw Error("changed arguments");
    calls+=this.label;
  }
}
const a=new Option<Fingerprint>(),b=new Option<Fingerprint>(),c=new Option<Fingerprint>();
a.value=new Hash("一");b.value=new Hash("🦀");c.value=new Hash("三");
nodes.stable_hash({opt_hash:a},context,hasher);
attributes.stable_hash({opt_hash:b,define_opaque:null,map:{}},context,hasher);
info.stable_hash({opt_hash:c},context,hasher);
console.log(calls);
a.value=null;
try{
  nodes.stable_hash({opt_hash:a},context,hasher);
  console.log("missing panic");
}catch{
  console.log("None",calls);
}

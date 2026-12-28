import {
  PartialEqForWithCachedTypeInfo,PartialOrdForWithCachedTypeInfo,OrdForWithCachedTypeInfo,
  DerefForWithCachedTypeInfo,HashForWithCachedTypeInfo,StableHashForWithCachedTypeInfo,
  type WithCachedTypeInfo,type EqForWithCachedTypeInfo
} from "../output/rustc_type_ir/src/ty_info";
import type {DebruijnIndex,TypeFlags,Ordering,Hasher,StableHashCtxt,StableHasher} from "../output/rustc_type_ir/src/@ty_info";

const context={} as StableHashCtxt,stable={} as StableHasher;
let calls="";
class Data{
  readonly eqMarker=true;
  constructor(readonly value:number){}
  eq(other:this){calls+="eq";return this.value===other.value;}
  cmp(other:this):Ordering{
    calls+="cmp";
    return this.value<other.value?-1:this.value>other.value?1:0;
  }
  hash<H extends Hasher>(s:H){calls+="hash";s.write(new Uint8Array([this.value]));}
  stable_hash<C extends StableHashCtxt>(c:C,s:StableHasher){
    if(c!==context||s!==stable)throw Error("wrong stable arguments");
    calls+="穩🦀"+this.value;
  }
}
function wrap<T>(internee:T):WithCachedTypeInfo<T>{
  return {internee,flags:{} as TypeFlags,outer_exclusive_binder:{} as DebruijnIndex};
}
class State implements Hasher{
  last=0;
  finish(){return BigInt(this.last);}
  write(bytes:Uint8Array){this.last=bytes[0];}
}
export function verify(){
  calls="";
  const a:EqForWithCachedTypeInfo<Data>=wrap(new Data(4)),b=wrap(new Data(9)),same=wrap(new Data(4));
  const eq=new PartialEqForWithCachedTypeInfo<Data>();
  const ord=new OrdForWithCachedTypeInfo<Data>(),partial=new PartialOrdForWithCachedTypeInfo<Data>();
  if(!eq.eq(a,same)||eq.eq(b,a))throw Error("cached fields affected equality");
  if(ord.cmp(a,b)!==-1||partial.partial_cmp(b,a)!==1||partial.partial_cmp(a,same)!==0)throw Error("order");
  if(new DerefForWithCachedTypeInfo<Data>().deref(a)!==a.internee)throw Error("reference");
  const bare=wrap("🙂");
  if(new DerefForWithCachedTypeInfo<string>().deref(bare)!=="🙂")throw Error("independent bound");
  const s=new State();
  new HashForWithCachedTypeInfo<Data>().hash(a,s);
  if(s.finish()!==4n)throw Error("wrong hasher");
  new StableHashForWithCachedTypeInfo<Data>().stable_hash(b,context,stable);
  if(calls!=="eqeqcmpcmpcmphash穩🦀9")throw Error(calls);
}
if(import.meta.main)verify();

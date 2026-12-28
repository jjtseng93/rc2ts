import {ThinVec} from "./collections";
import {FxHashMap, type Default} from "./undo-log";
import type {From} from "./snapshot";
export {ThinVec as PredicateObligations};
type MapOf<K,V>={map:FxHashMap<K,V>;undo_log:null;_marker:null};
export function storage<K,V>(factory:{default(map:Default<FxHashMap<K,V>>,log:Default<null>):MapOf<K,V>}){
  return factory.default(FxHashMap,{default(){return null}});
}
// Materialize a detached tagged record for by-value pattern matching.
class Delta {}
export function row<K,V>(record:Edit<K,V>){return Object.assign(new Delta(),record);}
type Edit<K,V>={tag:"Inserted",key:K}|{tag:"Overwrite",key:K,old_value:V}|{tag:"Purged"};
export function withFrom<K,V,U>(log:{push(value:Edit<K,V>,convert:From<Edit<K,V>,U>):void;clear():void},convert:From<Edit<K,V>,U>){
  return {
    push(value:Edit<K,V>){
      log.push(value,convert);
    },
    clear(){log.clear();}
  };
}
// Clone the mutable vector, sharing interned immutable handles as Rust Copy does.
type Value<V,O>={value:V,obligations:ThinVec<O>};
export function clone<V,O>(value:Value<V,O>){
  return {value:value.value,obligations:ThinVec.collect(value.obligations.iter())}
}
type Cloned<T>=T extends Value<infer V,infer O>?Value<V,O>:null;
export class Loaded<const K,V extends Value<unknown,unknown>|null,C>{
  constructor(readonly tag:K,readonly ty:V,readonly complete:C){}
  clone():Loaded<K,Cloned<V>,C>;
  clone(){
    return new Loaded(this.tag,this.ty===null?null:clone(this.ty),this.complete);
  }
}
export type Unit<K>=Loaded<K,null,null>;
export function unit<const A>(tag:A){return new Loaded(tag,null,null);}

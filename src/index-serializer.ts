// Host representation of a tuple index. The marker is deliberately not
// transferable between workers. Each constructor is its own type identity.
import type {Result} from "./compat";
type usize=number|bigint;
export function indexSize(n:usize){
  if(typeof n==="number"&&!Number.isSafeInteger(n))throw RangeError("inexact index");
  const exact=BigInt(n);
  if(exact<0n||exact>18446744073709551615n)throw RangeError("index does not fit usize");
  return n;
}
export type indexSize=usize;
export const ThreadLocalIndex=Symbol("thread local index");
type Marker=typeof ThreadLocalIndex;

export namespace serde {
  export interface Serializer {
    Ok:unknown;
    Error:unknown;
    serialize_u64(n:usize):Result<this["Ok"],this["Error"]>;
  }
  export const Serialize={
    serialize<S extends Serializer>(n:usize,s:S):Result<S["Ok"],S["Error"]>{return s.serialize_u64(indexSize(n));}
  };
  export type Serialize=Self;
}
export class Self {
  #type:struct;
  constructor(readonly _0:usize,readonly marker:Marker,type:struct){this.#type=type;}
  get type(){return this.#type;}
}
export class Pair {
  constructor(size:typeof indexSize,private readonly local:Marker,readonly plain:boolean){if(size!==indexSize)throw TypeError("index size");}
  make(n:usize,marker:Marker){
    if(marker!==this.local)throw TypeError("wrong thread-local marker");
    indexSize(n);
    return new Self(n,marker,this);
  }
  encode!:<S extends serde.Serializer>(self:Self,serializer:S)=>Result<S["Ok"],S["Error"]>;

  to_val!:(index:usize)=>Self;
  read!:(self:Self)=>usize;
  to_index(self:Self){
    if(self.type!==this)throw TypeError("wrong index type");
    return this.read(self);
  }
  serialize<S extends serde.Serializer>(self:Self,serializer:S){
    if(self.type!==this)throw TypeError("wrong index type");
    return this.encode(self,serializer);
  }
}
export type struct=Pick<Pair,"serialize"|"make">;
export function struct(size:typeof indexSize,t:Marker,plain:true):struct;
export function struct(size:typeof indexSize,t:Marker):Pair;
export function struct(size:typeof indexSize,t:Marker,plain=false){
  return new Pair(size,t,plain);
}
export function impl(s:struct,m:Pick<Pair,"to_val"|"to_index">|Pick<Pair,"serialize">){
  if(!(s instanceof Pair))throw TypeError("not an index tuple");
  if("serialize" in m)s.encode=m.serialize;
  else {
    if(s.plain)throw TypeError("not an indexed type");
    s.to_val=m.to_val;
    s.read=m.to_index;
  }
}
class Json implements serde.Serializer {
  declare Ok:string;
  declare Error:Error;
  serialize_u64(n:usize):Result<string,Error>{
    // JSON.stringify rejects BigInt. Its decimal form is valid JSON and
    // avoids rounding integers above Number.MAX_SAFE_INTEGER.
    return {ok:true,value:typeof n==="bigint"?String(n):JSON.stringify(n)};
  }
}
export const serde_json={
  to_string(v:Self){
    const r=v.type.serialize(v,new Json());
    return {unwrap(){if(!r.ok)throw r.error;return r.value;}};
  }
};

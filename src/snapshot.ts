import {usize as checked} from "./collection-map";
import {Ref,type usize} from "./linked";
export {Ref,usize,Vec,captureDebug,debug,assert,Some,None,PhantomData,type bool,type Option,type Rollback,type Debug} from "./linked";

// Logs with an exposed counter can use ena's default in_snapshot without
// a virtual call. The dictionary parameter distinguishes UndoLogs<T> at
// the call site, where Rust selects the trait impl by the input type.
type Count<T>={readonly num_open_snapshots:number;readonly _item?:T};
export const UndoLogs={
  num_open_snapshots<T>(log:Count<T>){return log.num_open_snapshots;},
  in_snapshot<T>(log:Count<T>){return log.num_open_snapshots>0;},
};

export type Variant<F extends Record<string,unknown[]>>={
  [K in keyof F]: F[K] extends []?Tag<K,null>:F[K] extends [infer T]?Tag<K,T>:Tag<K,null,Pair<F[K][0],F[K][1]>>
}[keyof F];
// Keep binary payloads in their own slot. The first value need not
// have the same shape as the payload of any unary variant.
class Pair<A,B>{
  constructor(readonly first:A,readonly second:B){}
}
export class Tag<const K,T,B=null>{
  static pair<K extends string,A,B>(name:K,a:A,b:B){return new Tag(name,null,new Pair(a,b));}
  declare private readonly brand:void;
  into(){return this;}
  constructor(public readonly tag:K,public readonly data:T,public readonly other:B){}
}
// Runtime witness for From<Self>, a unary tuple conversion, or a pair
// of nested tuple conversions. A single dispatch site handles a mixture
// without applying any conversion until the receiving log requests it.
export interface From<T,U>{readonly from:(value:T)=>U}
class Conversion<T>{
  constructor(private outer:string|null,private inner:string|null){}
  from(value:T){
    if(this.outer===null){
      if(!(value instanceof Tag))throw Error("tag expected");
      return value.into();
    }
    const input=this.inner===null?value:new Tag(this.inner,value,null);
    return new Tag(this.outer,input,null);
  }
}
export function From<T>(){
  function make(tag:[T] extends [Tag<string,unknown,unknown>]?null:never):From<T,T>;
  function make<K extends string>(tag:K):From<T,Tag<K,T>>;
  function make<K extends string,N extends string>(tag:K,inner:N):From<T,Tag<K,Tag<N,T>>>;
  function make(tag:string|null,inner:string|null=null):From<T,T|Tag<string,unknown,unknown>>{
    return new Conversion<T>(tag,inner);
  }
  return make;
}
export function assert_matches<T>(value:T|null,_pattern:typeof import("./compat").Some,message:string){
  if(value===null)throw Error(message);
}

// A borrowed suffix is lazy. Cloning its FilterMap copies the current
// position, not the contents of the slice or the previous iteration.
class Tail<T>{
  constructor(private values:SlotVec<T>,private start:number){
    if(start>values.len())throw RangeError("index");
  }
  any(test:(value:T)=>boolean){
    for(let i=this.start;i<this.values.len();i++)if(test(this.values.at(i)))return true;
    return false;
  }
  filter_map<U extends {}>(map:(x:T)=>U|null){
    return new FilterMap(this.values,this.start,map);
  }
}
class FilterMap<T,U extends {}>{
  constructor(private values:SlotVec<T>,private pos:number,private map:(x:T)=>U|null){}
  clone():FilterMap<T,U>{return new FilterMap(this.values,this.pos,this.map);}
  next():U|null{
    while(this.pos<this.values.len()){
      const result=this.map(this.values.at(this.pos++));
      if(result!==null)return result;
    }
    return null;
  }
}
// Addressable vector elements live in distinct cells for IndexMut.
export class SlotVec<T>{
  private data:Ref<T>[]=[];
  static new<T>(){return new SlotVec<T>();}
  push(value:T){this.data.push(new Ref(value));}
  extend<U>(values:Iterable<U>,from:From<U,T>){for(const x of values)this.push(from.from(x));}
  clear(){this.data.length=0;}
  len(){return this.data.length;}
  at_mut(i:usize){
    if(checked(i)>=this.data.length)throw RangeError("index");
    const item=this.data[i];
    if(!(item instanceof Ref))throw RangeError("missing slot");
    return item;
  }
  at(i:usize){return this.at_mut(i).value;}
  pop_back(){
    const last=this.at(this.data.length-1);
    this.data.pop();
    return last;
  }
  iter_from(i:usize){return new Tail(this,checked(i));}
}
export {Range,IndexKey} from "./snapshot-range";
export {OkValue} from "./compat";
export {FxIndexMap,Entries,type Iterator} from "./snapshot-rows";
export {span as instrument} from "./host-spans";
export {bug,unwrapOption as unwrap} from "./compat";
const direct=From<Tag<string,unknown,unknown>>()(null);
export function into<T extends Tag<string,unknown,unknown>>():From<T,T>;
export function into(){
  return direct;
}
export {InternedKey} from "./snapshot-key";
export {Ok,Err,type Result} from "./compat";
let sink:{pattern:string;args:unknown[]}[]|undefined;
export function captureInfo(target?:{pattern:string;args:unknown[]}[]){sink=target;}
export function info(pattern:string){
  const target=sink;
  if(target)return (...args:unknown[])=>{target.push({pattern,args});};
}
export {row,Loaded,unit,type Unit,storage,clone,PredicateObligations,withFrom} from "./snapshot-payload";
export {matches,_,ty,payload} from "./solver-match";
export {instrument_ret} from "./host-spans";
export {ThinVec} from "./collections";

// ena::undo_log (0.14.4), synchronous VecLog and by-reference map
// operations. The consuming Rust impl supplies reverse(), including all
// domain-specific handling of insert/overwrite/purge.
import {InternedKey} from "./snapshot-key";
import type {Ref} from "./linked";
import {panic} from "./c-bytes";

export type PhantomData<T>=null;
export const PhantomData=null;
export interface Default<T>{default():T}
export interface Borrow<T>{borrow():T}
export interface BorrowMut<T>{borrow_mut():T}
export interface Rollback<U>{reverse(undo:U):void}
export interface UndoLogs<T>{push(undo:T):void;clear():void}
export class Snapshot {
  constructor(readonly undo_len:number){}
}
export class VecLog<T> {
  private log:T[]=[];
  private depth=0;
  static default<T>(){return new VecLog<T>();}
  push(undo:T){this.log.push(undo);}
  clear(){this.log.length=0;this.depth=0;}
  num_open_snapshots(){return this.depth;}
  start_snapshot(){this.depth++;return new Snapshot(this.log.length);}
  private assert_open_snapshot(s:Snapshot){
    if(this.log.length<s.undo_len)panic("snapshot exceeds log length");
    if(this.depth===0)panic("no open snapshot");
  }
  rollback_to(values:()=>Rollback<T>,s:Snapshot){
    this.assert_open_snapshot(s);
    if(this.log.length>s.undo_len){
      const target=values();
      while(this.log.length>s.undo_len)target.reverse(this.log.pop()!);
    }
    this.depth--;
  }
  commit(s:Snapshot){
    this.assert_open_snapshot(s);
    if(this.depth===1){
      if(s.undo_len!==0)panic("nonempty root snapshot");
      this.log.length=0;
    }
    this.depth--;
  }
}
// In addition to scalar Copy keys, accept records whose hash and equality
// reduce to an interned identity. Reject ordinary objects before mutating the map.
export function clone<K>(key:K):K{
  switch(typeof key){
    case "bigint": case "string": case "boolean":return key;
    case "number":if(Number.isSafeInteger(key))return key;
  }
  if(key instanceof InternedKey)return key;
  throw TypeError("expected scalar Copy key");
}
export class FxHashMap<K,V>{
  private data=new Map<K|object,Ref<V>>();
  static default<K,V>(){return new FxHashMap<K,V>();}
  borrow(){return this;}
  borrow_mut(){return this;}
  entry(k:K){
    const map=this;
    return {or_default(init:()=>V){
      const item=map.get(k);
      if(item!==null)return item.value;
      const value=init();
      map.insert(k,value);
      return value;
    }};
  }
  get(k:K){return this.data.get(k instanceof InternedKey?k.identity:clone(k))??null;}
  index(k:K){
    const item=this.get(k);
    if(item===null)panic("no entry found for key");
    return item.value;
  }
  insert(k:K,v:V){
    const old=this.get(k);
    this.data.set(k instanceof InternedKey?k.identity:k,{value:v});
    return old;
  }
  remove(k:K){
    const old=this.get(k);
    this.data.delete(k instanceof InternedKey?k.identity:k);
    return old;
  }
  clear(){this.data.clear();}
}

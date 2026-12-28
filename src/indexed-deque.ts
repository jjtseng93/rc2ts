import {Mut} from "./compat";

// An element can itself be an Option. Box all present values, including a
// nested None. The cell is stable when the queue grows.
class MutableEntry<T>{constructor(readonly v:Mut<T>){}}
export type BoxedOption<T>={readonly v:T}|null;
export function boxedSome<T>(value:T):BoxedOption<T>{return {v:value};}
export class IndexedDeque<T>{
  private readonly slots=new Map<number,Mut<T>>();
  private start=0;
  static new<T>(){return new IndexedDeque<T>();}
  len(){return this.slots.size;}
  is_empty(){return this.slots.size===0;}
  clear(){this.slots.clear();this.start=0;}
  push_back(value:T){
    const index=this.start+this.slots.size;
    if(!Number.isSafeInteger(index))throw RangeError("usize exceeds the exact JS integer range");
    this.slots.set(index,new Mut(value));
  }
  index_mut(i:number){
    if(!Number.isSafeInteger(i)||i<0||i>=this.slots.size)throw RangeError("index out of bounds");
    return this.slots.get(this.start+i)!;
  }
  index(i:number){return this.index_mut(i).v;}
  front(){return this.slots.size?boxedSome(this.index(0)):null;}
  front_mut(){return this.slots.size?new MutableEntry(this.index_mut(0)):null;}
  back(){return this.slots.size?boxedSome(this.index(this.slots.size-1)):null;}
  back_mut(){return this.slots.size?new MutableEntry(this.index_mut(this.slots.size-1)):null;}
  pop_front(){
    if(!this.slots.size)return null;
    const value=this.front();
    this.slots.delete(this.start++);
    return value;
  }
}
export interface ReadIndex<I,Self,T>{index(self:Self,index:I):T}
export interface WriteIndex<I,Self,T>{index_mut(self:Self,index:I):Mut<T>}
// Check the index *before* growing the deque. Its one-past-the-end
// position must still fit the exact integer range used for JS indexing.
export const dequeIndex={
  add(n:number,m:number){
    const index=n+m;
    if(!Number.isSafeInteger(n)||!Number.isSafeInteger(m)||n<0||m<0||index>=Number.MAX_SAFE_INTEGER)
      throw RangeError("deque index exceeds the exact JS integer range");
    return index;
  },
  checked_sub(n:number,m:number){
    if(!Number.isSafeInteger(n)||!Number.isSafeInteger(m)||n<0||m<0)throw RangeError("invalid usize");
    return {unwrap(){
      if(n<m)throw RangeError("unwrapped None");
      return n-m;
    }};
  }
};

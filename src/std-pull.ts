// An unconstrained Rust T may itself use null or undefined. Keep the end
// flag separate from the element, including for an already advanced input.
import type {Result} from "./compat";

export abstract class Pull<T>{
  abstract next():IteratorResult<T,unknown>;
}

class Yielded<T>{
  readonly done=false;
  constructor(readonly value:T){}
}
class Exhausted{
  readonly done=true;
  readonly value=undefined;
}
export function into_iter<T>(items:readonly T[]){
  return new ArrayPull(items);
}

class ArrayPull<T> extends Pull<T>{
  private index=0;
  constructor(private readonly items:readonly T[]){super();}
  next(){
    return this.index<this.items.length?new Yielded(this.items[this.index++]):new Exhausted();
  }
  chain(rest:Pull<T>){return new Chain<T>(this,rest);}
}

// Fuse only the first input. Rust Chain delegates to the second input
// directly once the first one has returned None.
class Chain<T> extends Pull<T>{
  private exhausted=false;
  constructor(private readonly first:ArrayPull<T>,private readonly second:Pull<T>){super();}
  next(){
    if(!this.exhausted){
      const step=this.first.next();
      if(!step.done)return step;
      this.exhausted=true;
    }
    return this.second.next();
  }
  collect(){
    const out:T[]=[];
    for(;;){
      const step=this.next();
      if(step.done)return out;
      out.push(step.value);
    }
  }
}

// Protocol inputs can contain the unit type and nested Options. A bare
// null sentinel would conflate genuine values with a failed slice lookup.
export type Option<T>={readonly some:true;readonly value:T}|{readonly some:false};
export function Some<T>(value:T):Option<T>{return {some:true,value};}
export const None={some:false} as const;

// Keep named value payloads separate from positional fields in Bun's
// object analysis. Both forms retain the same tagged Option contract.
class NamedValue<T>{
  readonly some=true;
  constructor(readonly value:T){}
}
export const Option={Some<T>(value:T):Option<T>{return new NamedValue(value);}};
// Ordinal constructor tables can return several unrelated kinds at
// one projection. Keep their wrapped payloads distinct from the results
// of later conversions, so the latter still dispatch on concrete inputs.
class IndexedValue<T>{
  readonly some=true;
  constructor(readonly value:T){}
}
export function SomeAt<T>(value:T):Option<T>{return new IndexedValue(value);}
export function expect<T>(x:Option<T>,message:string){
  if(!x.some)throw new Error(message);
  return x.value;
}

// A reference obtained from different generic Option projections is
// still the original object. Keep primitive and nested Options on expect.
function reference<T extends object>(value:T){
  if(typeof value==="function")return value;
  if(!value||typeof value!=="object")throw TypeError("expected an object reference");
  return value;
}
export function unwrapRef<T extends object>(x:Option<T>,message:string):T{
  if(!x.some)throw new Error(message);
  return reference(x.value);
}

export interface DoubleEndedIterator<T> extends Pull<T>{
  next_back():IteratorResult<T,unknown>;
}
export class Copied<T> extends Pull<T> implements DoubleEndedIterator<T>{
  private start=0;
  private end:number;
  constructor(private readonly source:readonly T[]){
    super();
    this.end=source.length;
  }
  next(){
    return this.start<this.end?new Yielded(this.source[this.start++]):new Exhausted();
  }
  next_back(){
    return this.start<this.end?new Yielded(this.source[--this.end]):new Exhausted();
  }
}
export function get<T>(values:readonly T[],idx:number):Option<T>{
  return Number.isInteger(idx)&&idx>=0&&idx<values.length?Some(values[idx]):None;
}
export function last<T>(values:readonly T[]):Option<T>{
  return get(values,values.length-1);
}
export function split_last<T>(values:readonly T[]):Option<[T,readonly T[]]>{
  return values.length?Some([values[values.length-1],values.slice(0,-1)]):None;
}

// A caller-owned Iterable can be partially consumed. Ask for its iterator
// once, and never map an element before the consumer requests it.
class Mapped<T,U>{
  constructor(private readonly source:Iterator<T>,private readonly f:(value:T)=>U){}
  [Symbol.iterator](){return this;}
  next(){
    const item=this.source.next();
    return item.done?new Exhausted():new Yielded(this.f(item.value));
  }
}
export type IntoIterator<T>=Iterable<T>;
export const IntoIterator=class<T>{
  constructor(private readonly source:Iterable<T>){}
  map<U>(f:(value:T)=>U){return new Mapped(this.source[Symbol.iterator](),f);}
};

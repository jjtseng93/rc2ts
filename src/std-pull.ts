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

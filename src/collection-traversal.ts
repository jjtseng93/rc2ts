// Native storage for traversal operations. These APIs preserve Rust order,
// bounds and cursor semantics. No capacity or pointer is externally visible.
export class Vector<T extends {}>{
  private data:T[]=[];
  static new<T extends {}>(){return new Vector<T>();}
  static of<T extends {}>(value:T){const v=Vector.new<T>();v.push(value);return v;}
  clone(this:Vector<number>){const v=Vector.new<number>();v.data=this.data.slice();return v;}
  static with_capacity<T extends {}>(n:number){
    if(!Number.isSafeInteger(n)||n<0)throw RangeError("invalid vector length");
    return new Vector<T>();
  }
  pop(){return this.data.pop()??null;}
  push(x:T){this.data.push(x);}
  extend(values:Iterable<T>){for(const x of values)this.push(x);}
  reverse(){this.data.reverse();}
  [Symbol.iterator](){return this.data.values();}
}

// Borrowed frames retain the same iterator when their loop resumes. Keep
// this storage separate from vectors of numbers and owned pending values:
// combining their pop results loses object types on native Bun.
export class Stack<T extends {}>{
  private readonly data:T[]=[];
  static of<T extends {}>(value:T){
    const stack=new Stack<T>();
    stack.push(value);
    return stack;
  }
  is_empty(){return this.data.length===0;}
  last_mut(){
    if(this.is_empty())throw RangeError("empty stack");
    return this.data[this.data.length-1];
  }
  pop(){return this.data.pop()??null;}
  push(value:T){this.data.push(value);}
}

// A private worklist with only push and pop. Linked entries retain the
// concrete payload even on a version of Bun that widens Array.pop().
class Link<T extends {}>{
  constructor(readonly value:T,readonly prev:Link<T>|null){}
}
export class Lifo<T extends {}>{
  private top:Link<T>|null=null;
  private count=0;
  len(){return this.count;}
  last_mut(){return this.top?.value;}
  static new<T extends {}>(){return new Lifo<T>();}
  pop(){
    const last=this.top;
    if(!last)return null;
    this.top=last.prev;this.count--;
    return last.value;
  }
  push(value:T){this.top=new Link(value,this.top);this.count++;}
}

export class IndexSlice<I extends number,T extends boolean>{
  protected constructor(private readonly array:Uint8Array){}
  at(i:I){
    if(!Number.isSafeInteger(i)||Number(i)<0||Number(i)>=this.array.length)throw RangeError("index");
    return !!this.array[i] as T;
  }
  set(i:I,v:T){this.at(i);this.array[i]=Number(v);}
}
export class Flags<I extends number,T extends boolean> extends IndexSlice<I,T>{
  static from_elem_n<I extends number,T extends boolean>(x:T,n:number){
    if(!Number.isSafeInteger(n)||n<0)throw RangeError("invalid index vector length");
    const array=new Uint8Array(n);if(x)array.fill(1);return new Flags<I,T>(array);
  }
}

// Unit continuation. Break values must be neither null nor undefined.
// Continue uses undefined. A break with the unit payload can use null,
// distinct from both Continue and a break carrying an object.
export type ControlFlow<T extends {}|null>=T|undefined;
export const ControlFlow={
  Continue(){return undefined;},
  Break<T extends {}|null>(v:T){return v;}
};
export namespace fmt {
  export type Result=string;
  export interface Debug{fmt(f:Formatter):Result;}
  export class Formatter{
    debug_set(){return new DebugSet();}
  }
  class DebugSet{
    private values:number[]=[];
    entry(n:number){this.values.push(n);}
    finish(){return "{"+this.values.join(", ")+"}";}
  }
}
export function check(value:Iterable<number>|string,expected:number[]|string){
  if(!Bun.deepEquals(typeof value==="string"?value:[...value],expected))throw Error("assertion failed");
}
export function format(spec:string,value?:fmt.Debug):string{
  if(spec==="{:?}"&&value)return value.fmt(new fmt.Formatter());
  if(value||/[{}]/.test(spec.replaceAll("{{","").replaceAll("}}","")))throw SyntaxError("invalid format");
  return spec.replaceAll("{{","{").replaceAll("}}","}");
}

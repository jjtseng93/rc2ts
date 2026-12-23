export {Indexed,Ordering,Ord,mem,assert_eq,assert_ne,debug_assert,debug_assert_eq,type Idx} from "./indexed-storage";
// Host storage for compiler collections. IndexVec carries its Rust index
// type without changing the actual JavaScript array.
export type {Cases,bool,u8,u16,u32,u64,usize,i8,i16,i32,i64,isize} from "./compat";
export type NamedCases<F> = import("./compat").Cases<F,{[K in keyof F]:K},"kind">;
declare const indexType:unique symbol;
export type IndexVec<I,T> = T[] & {readonly [indexType]?:(index:I)=>I};
export type SmallVec<A extends [unknown,number]> = A[0][];
export type Vec<T> = T[];
export class ThinVec<T>{
  private readonly items:T[]=[];
  static new<T>(){return new ThinVec<T>();}
  is_empty(){return this.items.length===0;}
  push(value:T){this.items.push(value);}
  clear(){this.items.length=0;}
  iter():readonly T[]{return this.items;}
  as_slice():readonly T[]{return this.items;}
  as_mut_slice(){return this.items;}
  // Rust retain_mut preserves order. Keep the current value and remaining
  // tail on unwind, and preserve the original array object on both paths.
  retain_mut(test:(item:T)=>boolean){
    const data=this.items,n=data.length;
    let read=0,write=0;
    try{
      for(;read<n;read++){
        const item=data[read];
        if(test(item)){
          if(write<read)data.copyWithin(write,read,read+1);
          write++;
        }
      }
    }finally{
      if(write<read){
        data.copyWithin(write,read);
        data.splice(n+write-read);
      }
    }
  }
}

// A mutable handle inside Option owns its buffer until a swap. It stays
// separate from the outer vector so Bun sees stable element types when
// both vectors are mutated by the same callback.
class VecRef<T>{
  private readonly items:T[]=[];
  static new<T>(){return new VecRef<T>();}
  is_empty(){return this.items.length===0;}
  push(value:T){this.items.push(value);}
  clear(){this.items.length=0;}
  as_slice():readonly T[]{return this.items;}
  as_mut_slice(){return this.items;}
  extend_from_slice(source:readonly T[]){
    const n=source.length;
    for(let i=0;i<n;i++)this.items.push(source[i]);
  }
  append(other:VecRef<T>){
    if(other===this)throw TypeError("append requires distinct vectors");
    this.extend_from_slice(other.items);
    other.clear();
  }
}

export class Option<T>{
  value:(T extends ThinVec<infer A>?VecRef<A>:T)|null=null;
  as_mut(){return this;}
  get(){return this.value;}
  get_or_insert_default<U>(this:Option<ThinVec<U>>):VecRef<U>{
    return this.value??=VecRef.new<U>();
  }
  unwrap(){
    if(this.value===null)throw Error("unwrapped None");
    return this.value;
  }
}
export function swap<T>(a:Option<T>,b:Option<T>){
  const first=a.value;
  a.value=b.value;
  b.value=first;
}
export function match<T,R>(cell:Option<ThinVec<T>>,arms:{None:()=>R;Some:(value:VecRef<T>)=>R}){
  const value=cell.value;
  return value===null?arms.None():arms.Some(value);
}
// A verified #[cold] forwarding hint. Its only consumer is the emitted
// immediate invocation outline(() => body)(). Keeping the actual call at
// this site preserves the closure and lets AOT see a single callee.
export function outline<R>(f:()=>R):()=>R{return f;}

// The projected cache has no interior references escaping a JS agent.
// Each shared handle counts once, even if the JS handle is borrowed.
type Shared<T>={value:T;owners:number};
export class Arc<T>{
  private released=false;
  private constructor(private readonly shared:Shared<T>){}
  private cell(){
    if(this.released)throw ReferenceError("released Arc");
    return this.shared;
  }
  static new<T>(value:T,replaced?:Arc<T>){
    const next=new Arc({value,owners:1});
    replaced?.release();
    return next;
  }
  static clone<T>(source:Arc<T>){
    const cell=source.cell();
    cell.owners++;
    return new Arc(cell);
  }
  static get_mut<T>(source:Arc<T>):{value:T}|null{
    const cell=source.cell();
    return cell.owners===1?cell:null;
  }
  static ptr_eq<T>(a:Arc<T>,b:Arc<T>){return a.cell()===b.cell();}
  get value():Readonly<T>{return this.cell().value;}
  release(){
    const cell=this.cell();
    cell.owners--;
    this.released=true;
  }
}

// Synchronous single-agent initialization. A failed initializer may be
// retried, and a reentrant initializer cannot observe a partial result.
export class OnceLock<T>{
  private slot?:Map<number,T>;
  private busy=false;
  get(){return this.slot?.get(0)??null;}
  get_or_init(make:()=>T):T{
    const slot=this.slot??=new Map<number,T>();
    if(this.busy)throw Error("recursive OnceLock initialization");
    this.busy=true;
    try{
      const value=slot.getOrInsertComputed(0,make);
      if(value==null){slot.clear();throw TypeError("empty OnceLock initializer");}
      return value;
    }finally{this.busy=false;}
  }
}

// Host storage for compiler collections. IndexVec carries its Rust index
// type without changing the actual JavaScript array.
export type {Option,bool,u8,u16,u32,u64,usize,i8,i16,i32,i64,isize} from "./compat";
declare const indexType:unique symbol;
export type IndexVec<I,T> = T[] & {readonly [indexType]?:(index:I)=>I};
export type SmallVec<A extends [unknown,number]> = A[0][];
export type Vec<T> = T[];
export type ThinVec<T> = T[];
export const ThinVec={new<T>():ThinVec<T>{return [];}};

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

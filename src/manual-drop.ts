// Owned tempfile handles arrive from the caller. Rust consumes a value when
// moving it to ManuallyDrop, then grants it to exactly one destructor.
export interface TempDir{
  path():string;
  keep():string;
  [Symbol.dispose]():void;
}
export interface Drop<T>{drop(self:T):void}
export interface AsRefImpl<Path,T>{as_ref(self:T):Path}

const owned=new WeakSet<object>();
export class ManuallyDrop<T extends {path():string}>{
  private constructor(private readonly inner:T){}
  static new<T extends {path():string}>(value:T){
    if(owned.has(value))throw Error("value already moved");
    owned.add(value);
    return new ManuallyDrop(value);
  }
  private moved=false;
  private borrow(){
    if(this.moved)throw Error("value already taken");
    return this.inner;
  }
  static take<T extends {path():string}>(slot:ManuallyDrop<T>){
    const value=slot.borrow();
    slot.moved=true;
    return value;
  }
  path(){return this.borrow().path();}
}

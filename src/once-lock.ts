// Synchronous single-agent initialization. A failed initializer may be
// retried, and a reentrant initializer cannot observe a partial result.
export class OnceLock<T>{
  static new<T>(){return new OnceLock<T>();}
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

// Storage for SmallVec with Copy elements. A borrowed slice always
// observes exactly the initialized prefix at that call.
export interface DebugValue{debug(pretty:boolean):string}
export class ArgVec<T extends DebugValue>{
  private data:T[];
  private capacity:number;
  private constructor(n:number){
    if(!Number.isSafeInteger(n)||n<0)throw RangeError("invalid capacity");
    this.capacity=n;
    this.data=new Array<T>(n);
    this.data.length=0;
  }
  static with_capacity<T extends DebugValue>(capacity:number){return new ArgVec<T>(capacity);}
  reserve(additional:number){
    const length=this.data.length,end=length+additional;
    if(!Number.isSafeInteger(end)||additional<0)throw RangeError("invalid reserve");
    if(end<=this.capacity)return;
    this.capacity=end;
    const storage=new Array<T>(end);
    storage.length=0;
    for(let i=0;i<length;i++)storage.push(this.data.at(i)!);
    this.data=storage;
  }
  len(){return this.data.length;}
  push(value:T){this.data.push(value);}
  as_slice():readonly T[]{return this.data;}
  debug(pretty:boolean){
    if(!this.data.length)return "[]";
    const values:string[]=[];
    for(let i=0;i<this.data.length;i++){
      const arg=this.data.at(i)!;
      const text=arg.debug(pretty);
      values.push(pretty?"    "+text.replaceAll("\n","\n    ")+",":text);
    }
    return pretty?"[\n"+values.join("\n")+"\n]":"["+values.join(", ")+"]";
  }
}

// Formatting is evaluated only on a failed assertion, including Debug
// implementations that require an active compiler context.
export function assert_index_eq(a:number,b:number,message:string,x:DebugValue,y:DebugValue){
  if(a===b)return;
  let first=true;
  throw RangeError("assertion `left == right` failed: "+message.replace(/\{\w+:#\?\}/g,()=>{
    if(first){first=false;return x.debug(true);}
    return y.debug(true);
  })+"\n  left: "+a+"\n right: "+b);
}
export function assert_debug(condition:boolean,message:string,x:DebugValue,y:DebugValue){
  if(condition)return;
  let first=true;
  throw RangeError(message.replace(/\{\w+:\?\}/g,()=>{
    if(first){first=false;return x.debug(false);}
    return y.debug(false);
  }));
}

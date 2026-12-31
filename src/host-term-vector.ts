// Mutable Vec and immutable windows. Keep callbacks inline at the consuming
// operation. All window traversals finish before mutating the vector again.
class First<T>{
  constructor(readonly value:T|null){}
  is_some_and(f:(item:T)=>boolean){return this.value!==null&&f(this.value);}
}
class Next<T>{
  constructor(readonly value:T|null){}
  unwrap(){if(this.value===null)throw Error("unwrapped None");return this.value;}
}
class Once<T>{
  readonly #items:T[];
  constructor(items:T[]){this.#items=items;}
  #pos=0;
  chain_slice(source:readonly T[]){
    for(let i=0;i<source.length;i++)this.#items.push(source.at(i)!);
    return this;
  }
  chain(source:Once<T>){
    while(source.#pos<source.#items.length)this.#items.push(source.#items.at(source.#pos++)!);
    return this;
  }
  next(){return new Next(this.#pos<this.#items.length?this.#items.at(this.#pos++)!:null);}
}
export const iter={once<T>(value:T){return new Once([value]);}};

class Mapped<T>{
  constructor(private readonly values:T[]){}
  collect(){return this.values;}
}
class Windows<T>{
  constructor(private readonly items:readonly T[],private readonly size:number){
    if(size<1)throw RangeError("empty window");
  }
  private window(i:number){
    const out:T[]=[];
    for(let j=0;j<this.size;j++)out.push(this.items.at(i+j)!);
    return out;
  }
  map<U>(fn:(window:readonly T[])=>U){
    const values:U[]=[];
    for(let i=0;i+this.size<=this.items.length;i++)values.push(fn(this.window(i)));
    return new Mapped(values);
  }
  enumerate(){
    return new Enumerated(this.items,this.size);
  }
}
class Enumerated<T>{
  constructor(private readonly items:readonly T[],private readonly size:number){}
  filter_map<U extends {}>(fn:(index:number,window:readonly T[])=>U|null){
    const values:U[]=[];
    for(let i=0;i+this.size<=this.items.length;i++){
      const out:T[]=[];
      for(let j=0;j<this.size;j++)out.push(this.items.at(i+j)!);
      const item=fn(i,out);if(item!==null)values.push(item);
    }
    return new Collected(values);
  }
}
class Entries<T>{
  constructor(private readonly values:T[]){}
  collect(){return this.values;}
}
class Collected<T>{
  constructor(private readonly values:T[]){}
  map<U>(fn:(item:T)=>U){
    const out:U[]=[];
    for(const value of this.values)out.push(fn(value));
    return new Entries(out);
  }
}
export class TreeVec<T>{
  readonly #items:T[]=[];
  get data(){const values:T[]=[];for(let i=0;i<this.len();i++)values.push(this.#items.at(i)!);return values;}
  static with_capacity<T>(n:number){
    if(n<0||!Number.isSafeInteger(n))throw RangeError("invalid capacity");
    return new TreeVec<T>();
  }
  len(){return this.#items.length;}
  first(){return new First(this.len()?this.#items.at(0)!:null);}
  last(){return new First(this.len()?this.#items.at(-1)!:null);}
  push(item:T){this.#items.push(item);}
  pop(){return this.#items.pop();}
  remove(index:number){
    if(index<0||index>=this.len())throw RangeError("invalid index");
    this.#items.splice(index,1);
  }
  insert(index:number,value:T){
    if(index<0||index>this.len())throw RangeError("invalid index");
    this.#items.splice(index,0,value);
  }
  private set(i:number,value:T){Array.prototype.splice.call(this.#items,i,1,value);}
  retain(test:(item:T)=>boolean){
    let n=0;
    for(let i=0;i<this.len();i++)if(test(this.#items.at(i)!))this.set(n++,this.#items.at(i)!);
    while(this.len()>n)this.#items.pop();
  }
  dedup_by(same:(right:T,left:T)=>boolean){
    if(this.#items.length<2)return;
    let n=1;
    for(let i=1;i<this.len();i++)if(!same(this.#items.at(i)!,this.#items.at(n-1)!))this.set(n++,this.#items.at(i)!);
    while(this.len()>n)this.#items.pop();
  }
  windows(size:number){return new Windows(this.#items,size);}
}

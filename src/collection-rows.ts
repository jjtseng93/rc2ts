export function expect<T>(v:T,msg="unwrapped None"):NonNullable<T>{
  if(v==null)throw Error(msg);
  return v;
}
// Only for (0..num_nodes()).map(Idx::new).map(f).collect(), with
// a scalar index and no intermediate consumer. Invoke each f in turn.
export function iter_nodes<G extends {Node:number;num_nodes():number;iter_nodes?():Iterable<number>}>(g:G){
  const custom="iter_nodes" in g&&g.iter_nodes?g.iter_nodes():undefined,n=custom===undefined?g.num_nodes():0;
  return {map<T>(f:(key:G["Node"])=>T){
    const data:T[]=[];
    if(custom!==undefined){for(let value of custom)data.push(f(value));}
    else for(let i=0;i<n;i++)data.push(f(i));
    return data;
  }};
}
export function assert_strings_eq(a:readonly string[],b:readonly string[]){
  if(a.length!==b.length||a.some((v,i)=>v!==b[i]))throw Error("assertion failed");
}
export function index<I extends number>(v:readonly I[],i:I){
  const j=i>>>0;
  if(j!==i||j>=v.length)throw RangeError("index out of bounds");
  return Number(v[j]) as I;
}
// Option::take clears the cell before the value can be unwrapped.
// Independent cells avoid mixing nullable object slots with array rows.
class Slot<T>{
  constructor(public value:T|null){}
  is_none(){return this.value===null;}
}
export function slotAt<I extends number,T>(v:Slots<I,T>,i:I){return v.at(i);}
export function bounds():never{throw RangeError("index out of bounds");}
export class Slots<I extends number,T>{
  static from_elem<I extends number,T>(value:T|null,src:{len():number}){return Slots.from_elem_n<I,T>(value,src.len());}
  len(){return this.data.length;}
  at_mut(i:I){
    const data=this.data,j=i>>>0;
    if(j!==i||j>=data.length)throw RangeError("index out of bounds");
    return data[j];
  }
  private data:Slot<T>[]=[];
  static from_elem_n<I extends number,T>(value:T|null,n:number){
    const r=new Slots<I,T>();
    for(let i=0;i<n;i++)r.data.push(new Slot(value));
    return r;
  }
  at(i:I){
    const data=this.data,j=i>>>0;
    if(j!==i||j>=data.length)throw RangeError("index out of bounds");
    return data[j].value;
  }
  set(i:I,v:T|null){
    const data=this.data,j=i>>>0;
    if(j!==i||j>=data.length)throw RangeError("index out of bounds");
    data[j].value=v;
  }
  take(i:I){
    const data=this.data,j=i>>>0;
    if(j!==i||j>=data.length)throw RangeError("index out of bounds");
    const v=data[j].value;data[j].value=null;return v;
  }
  every(fn:(v:T|null,key:I)=>boolean){
    for(let i=0;i<this.data.length;i++)if(!fn(this.data[i].value,i as I))return false;
    return true;
  }
}
export class Rows<I extends number,T>{
  readonly data:T[][]=[];
  static from_fn_n<I extends number,T>(fn:(i:I)=>T[],n:number){
    const r=new Rows<I,T>();
    for(let i=0;i<n;i++)r.data.push(fn(i as I));
    return r;
  }
  at(i:I){
    const data=this.data,j=i>>>0;
    if(j!==i||j>=data.length)throw RangeError("index out of bounds");
    return data[j];
  }
}
export function join<T>(items:readonly T[],f:(v:T)=>string,sep:string){
  const out:string[]=[];for(let v of items)out.push(f(v));return out.join(sep);
}

// The outer Option is undefined for an unallocated row. The inner Option
// is null for an allocated empty slot. Only Copy elements use copied().
class BorrowedOption<T extends {}>{
  constructor(private value:T|null|undefined){}
  copied(){return this;}
  flatten(){return new FlatOption(this.value??null);}
}
class FlatOption<T extends {}>{
  constructor(private value:T|null){}
  unwrap_or(other:T){return this.value??other;}
}

export class OptionalRows<I extends number,T extends {}>{
  private data=new Map<I,T>();
  private length=0;
  static default<I extends number,T extends {}>(){return new OptionalRows<I,T>();}
  get(i:I){
    if(!Number.isInteger(i)||i<0)throw RangeError("invalid index");
    return new BorrowedOption(i<this.length?this.data.get(i)??null:undefined);
  }
  insert(i:I,value:T){
    if(!Number.isInteger(i)||i<0||i>=0xffffffff)throw RangeError("invalid index");
    const old=this.data.get(i);
    this.data.set(i,value);
    this.length=Math.max(this.length,Number(i)+1);
    return old??null;
  }
  remove(i:I){
    if(!Number.isInteger(i)||i<0)throw RangeError("invalid index");
    const old=this.data.get(i);
    this.data.delete(i);
    return old??null;
  }
}

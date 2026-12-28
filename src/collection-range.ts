// The generated methods own the interval logic. These are the standard
// vector, range and option operations used with exact u32/usize indices.
import {partition_point} from "./collection-pairs";

export type Idx=number;
export type u32=number;
export type usize=number;
export type Option<T>=T|null;
export const None=null;
export function Some<T extends number|boolean|object>(v:T){return v;}
export type PhantomData<T>=undefined;
export const PhantomData=undefined;
export const I={new<T extends Idx>(v:number){
  if(!Number.isInteger(v)||v<0||v>0xffff_ffff)throw RangeError("expected u32 index");
  return v as T;
}};
export const cmp={min:Math.min,max:Math.max};
export function checked_sub(a:number,b:number){return a<b?null:a-b;}
export enum Bound{Included,Excluded,Unbounded}
class Endpoint<I extends Idx>{
  constructor(readonly kind:Bound,private value:I){}
  index(){return this.value;}
}
export class RangeBounds<I extends Idx=number>{
  constructor(readonly start:I,readonly last:I,private left:Bound,private right:Bound){}
  start_bound(){return new Endpoint(this.left,this.start);}
  end_bound(){return new Endpoint(this.right,this.last);}
  contains(index:I){let i=Number(index);
    return (this.left===Bound.Unbounded||i>Number(this.start)||i===Number(this.start)&&this.left===Bound.Included)&&
      (this.right===Bound.Unbounded||i<Number(this.last)||i===Number(this.last)&&this.right===Bound.Included);
  }
  clone(){return this;}
  values(){
    const rows:I[]=[];
    if(this.left===Bound.Unbounded||this.right===Bound.Unbounded)throw RangeError("unbounded range");
    for(let i=Number(this.start)+Number(this.left===Bound.Excluded);i<Number(this.last)||i===Number(this.last)&&this.right===Bound.Included;i++)
      rows.push(i as I);
    return rows;
  }
}
export class RangeInclusive<I extends Idx=number> extends RangeBounds<I>{
  constructor(v:{start:I,last:I}){super(I.new<I>(v.start),I.new<I>(v.last),Bound.Included,Bound.Included);}
  into(){return this;}
}
export function inclusive<I extends Idx>(start:I,last:I){return new RangeInclusive({start,last});}
export function range(start?:number,end?:number){
  return new RangeBounds(I.new(start??0),I.new(end??0),start===undefined?Bound.Unbounded:Bound.Included,end===undefined?Bound.Unbounded:Bound.Excluded);
}
class Ranges<I extends number>{
  constructor(private rows:RangeInclusive<I>[]){}
  private cursor=0;
  next(){return this.rows.at(this.cursor++)??null;}
  all(f:(x:RangeInclusive<I>)=>boolean){
    for(let x=this.next();x!==null;x=this.next())if(!f(x))return false;
    return true;
  }
  find_map(f:(x:RangeInclusive<I>)=>boolean|null){
    for(let x=this.next();x!==null;x=this.next()){
      const y=f(x);
      if(y!==null)return y;
    }
    return null;
  }
  collect(){return this.rows.slice(this.cursor);}
  flatten(){return new Elements(this.rows);}
}
class Elements<I extends number>{
  constructor(private rows:RangeInclusive<I>[]){}
  collect(){
    const result:I[]=[];
    for(let x of this.rows)for(let i=0;i<=x.last-x.start;i++)result.push((x.start+i) as I);
    return result;
  }
}
export class SmallVec<T extends [number,number]>{
  static new<T extends [number,number]>(){return new SmallVec<T>();}
  private slots:T[]=[];
  len(){return this.slots.length;}
  is_empty(){return !this.slots.length;}
  push(value:T){this.slots.push(value);}
  private index(i:number,limit=this.len()){
    if(!Number.isInteger(i)||i<0||i>limit)throw RangeError("vector index");
    return i;
  }
  at(i:number){return this.slots.at(this.index(i,this.len()-1))!;}
  set(i:number,value:T){this.slots.splice(this.index(i,this.len()-1),1,value);}
  insert(i:number,value:T){this.slots.splice(this.index(i),0,value);}
  drain(i:number,j:number){this.slots.splice(this.index(i,this.index(j)),j-i);}
  last_mut(){return this.slots.at(-1)??null;}
  clear(){this.slots.length=0;}
  clone_from(other:SmallVec<T>){
    if(this===other)throw Error("overlapping mutable vector borrow");
    this.clear();
    for(let i=0;i<other.len();i++){
      const [a,b]=other.at(i);
      this.push([a,b] as T);
    }
  }
  iter(){return this;}
  map<I extends number>(f:(x:T)=>RangeInclusive<I>){
    const items:RangeInclusive<I>[]=[];
    for(let i=0;i<this.slots.length;i++)items.push(f(this.at(i)));
    return new Ranges(items);
  }
  partition_point(f:(x:T)=>boolean){
    return partition_point(this.slots,f);
  }
}
export function assert(v:boolean,msg="assertion failed",...data:unknown[]){
  if(!v)throw Error(msg+" "+JSON.stringify(data));
}
export const debug_assert=assert;
// The client parser restricts these comparisons to nonnegative integral
// values, null, arrays of indices and same-layout range records.
export function assert_eq(a:unknown,b:unknown,msg="assertion failed",...data:unknown[]){
  if(JSON.stringify(a)!==JSON.stringify(b))throw Error(msg+" "+JSON.stringify([a,b,data]));
}

// Dense IndexVec over non-null row objects. Both get and get_mut return
// borrowed references, while ensure_contains_elem calls fill separately for
// each missing position. pick2_mut checks both indices before returning.
export class IndexVec<K extends number,T extends {clone():T}>{
  private data:T[]=[];
  static new<K extends number,T extends {clone():T}>(){return new IndexVec<K,T>();}
  clone(){
    const copy=new IndexVec<K,T>();
    for(const row of this.data)copy.data.push(row.clone());
    return copy;
  }
  get(i:K){return this.data.at(I.new(i))??null;}
  get_mut(i:K){return this.get(i);}
  indices(){
    const output:K[]=[];
    for(let i=0;i<this.data.length;i++)output.push(i as K);
    return output;
  }
  iter_enumerated(){
    const output:[K,T][]=[];
    for(let i=0;i<this.data.length;i++)output.push([i as K,this.data.at(i)!]);
    return output;
  }
  ensure_contains_elem(i:K,fill:()=>T){
    const min=I.new(i)+1;
    if(min>0xffff_ffff)throw RangeError("index vector capacity");
    while(this.data.length<min)this.data.push(fill());
    return this.data.at(i)!;
  }
  pick2_mut(a:K,b:K):[T,T]{
    const x=this.get(a),y=this.get(b);
    if(!x||!y)throw RangeError("Some indices among ("+a+", "+b+") are out of bounds");
    if(a===b)throw RangeError("Indices "+a+" and "+b+" are not disjoint!");
    return [x,y];
  }
}

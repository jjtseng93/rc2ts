// Borrow initialized slots of a mutable vector. Indices denote elements,
// not byte addresses. Insertion and truncation invalidate older views.
export type usize=number;
export interface IntoIterator<T>{into_iter():Iterable<T>}
export type FnMut<A,B>=(value:A)=>B;

function checked(index:number,max:number){
  if(index<0||!Number.isSafeInteger(index)||index>max)throw RangeError("vector index");
  return index;
}
export interface Const<T>{add(n:usize):Const<T>;read():T}
export class Mut<T> implements Const<T>{
  constructor(private owner:Vec<T>,private pos:usize,private stamp:usize){}
  add(n:usize){return new Mut(this.owner,this.pos+checked(n,this.owner.len()-this.pos),this.stamp)}
  read(){return this.owner.slot(this.stamp,this.pos).at(this.pos)!}
  write(value:T){this.owner.slot(this.stamp,this.pos).fill(value,this.pos,this.pos+1)}
}
export const ptr={
  read<T>(at:Const<T>){return at.read()},
  write<T>(at:Mut<T>,value:T){at.write(value)},
};

export interface Bound<T>{
  len():usize;
  set_len(n:usize):void;
  as_ptr():Const<T>;
  as_mut_ptr():Mut<T>;
  insert(at:usize,value:T):void;
}
export class Vec<T> implements Bound<T>{
  private stamp=0;
  constructor(private rows:T[]){}
  len(){return this.rows.length}
  set_len(n:usize){this.rows.splice(checked(n,this.len()));this.stamp++}
  insert(at:usize,value:T){this.rows.splice(checked(at,this.len()),0,value);this.stamp++}
  slot(stamp:usize,index:usize){
    if(stamp!==this.stamp)throw Error("stale vector pointer");
    checked(index,this.len()-1);
    return this.rows;
  }
  as_slice(){return this}
  as_mut_slice(){return this}
  as_ptr():Const<T>{return new Mut(this,0,this.stamp)}
  as_mut_ptr(){return new Mut(this,0,this.stamp)}
  into_iter(){return this.rows}
}
export type ThinVec<T>=Vec<T>;
export type SmallVec<T,N extends usize>=Vec<T>&{readonly inline?:N};

export abstract class Drop<T>{
  private active=true;
  constructor(readonly v:T){}
  abstract drop():void;
  forget(){this.active=false}
  [Symbol.dispose](){if(this.active){this.active=false;this.drop()}}
}
export const mem={forget<T>(v:Drop<T>){v.forget()}};

// Bind an explicit trait dictionary to a borrowed vector without copying it.
export class View<V,T> implements Bound<T>{
  constructor(private value:V,private impl:()=>{
    len(self:V):usize;set_len(self:V,n:usize):void;
    as_ptr(self:V):Const<T>;as_mut_ptr(self:V):Mut<T>;
    insert(self:V,index:usize,value:T):void;
  }){}
  len(){return this.impl().len(this.value)}
  set_len(n:usize){this.impl().set_len(this.value,n)}
  as_ptr(){return this.impl().as_ptr(this.value)}
  as_mut_ptr(){return this.impl().as_mut_ptr(this.value)}
  insert(at:usize,value:T){this.impl().insert(this.value,at,value)}
}

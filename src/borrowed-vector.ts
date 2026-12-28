// A borrowed Rust vector can be iterated without copying the caller's
// array. Mapping stays lazy until collect moves the output into a vector.
export type Vec<T>=T[];
export function Vec<T>(rows:readonly T[]){
  return new Borrowed(rows);
}
class Borrowed<T>{
  constructor(private readonly rows:readonly T[]){}
  iter(){return new Iter(this.rows);}
}
class Iter<T>{
  constructor(private readonly rows:readonly T[]){}
  map<U>(fn:(item:T)=>U){return new Mapped(this.rows,fn);}
}
class Mapped<T,U>{
  private position=0;
  constructor(private readonly rows:readonly T[],private readonly fn:(item:T)=>U){}
  collect<V extends Vec<U>>(){
    const out:V[number][]=[];
    while(this.position<this.rows.length)out.push(this.fn(this.rows[this.position++]));
    return new Owned(out);
  }
}
class Owned<T>{
  constructor(private items:T[]|null){}
  into_boxed_slice(){
    if(this.items===null)throw TypeError("vector was already moved");
    const values=this.items;
    this.items=null;
    return Object.seal(values);
  }
}
export function utf8_compare(a:string,b:string){
  return Buffer.compare(Buffer.from(a),Buffer.from(b));
}

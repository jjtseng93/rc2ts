// A Rust Symbol already has canonical string identity. Map holds only
// the position so that overwriting a key never changes iteration order.
// The compiler checks Copy and generates a field-based copy operation.
export interface Iterator<T> extends Iterable<T>{ next(): T|null }
// Keep the Rust next() contract for explicit calls. ES iteration borrows
// the same cursor and only requests a new Copy value when advanced.
class Cursor<T>{
  constructor(private readonly input:Iterator<T>){}
  next():IteratorResult<T,undefined>{
    const value=this.input.next();
    return value===null?{done:true,value:undefined}:{done:false,value};
  }
}
// Wrap the same cursor for JS iteration, leaving explicit Rust next()
// calls and short-circuit consumers at their original positions.
export abstract class RustIterator<T extends {}> implements Iterator<T>{
  abstract next():T|null;
  enumerate():Enumerate<T>{return new Enumerate(this);}
  [Symbol.iterator]():Cursor<T>{return new Cursor(this);}
}
class Enumerate<T extends {}> extends RustIterator<[number,T]>{
  private index=0;
  constructor(private base:RustIterator<T>){super();}
  next(){
    const value=this.base.next();
    return value===null?null:[this.index++,value] as [number,T];
  }
}
class Borrowed<T extends {}>{
  constructor(private value:T|null,private copy:(v:T)=>T){}
  copied(){return this.value===null?null:this.copy(this.value);}
}
class Values<T extends {}> implements Iterator<T>{
  private index=0;
  constructor(private items:readonly {value:T}[],private copy:(v:T)=>T){}
  copied(){return this;}
  [Symbol.iterator]():Cursor<T>{return new Cursor(this);}
  next(){return this.index<this.items.length?this.copy(this.items[this.index++].value):null;}
}
export class SymbolIndexMap<K extends string,V extends {}>{
  private readonly map=new Map<K,number>();
  private readonly items:{value:V}[]=[];
  private constructor(private copy:(v:V)=>V){}
  static default<K extends string,V extends {}>(copy:(v:V)=>V){return new SymbolIndexMap<K,V>(copy);}
  get(k:K){
    const i=this.map.get(k);
    return new Borrowed(i===undefined?null:this.items[i].value,this.copy);
  }
  insert(k:K,v:V){
    const i=this.map.get(k);
    if(i===undefined){
      this.map.set(k,this.items.length);
      this.items.push({value:v});
      return null;
    }
    const old=this.items[i].value;
    this.items[i].value=v;
    return old;
  }
  values(){return new Values(this.items,this.copy);}
}

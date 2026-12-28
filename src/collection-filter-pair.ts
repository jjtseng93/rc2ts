export interface Pull<T> extends Iterable<T>{next():T|null}
// Native iterator adapters for map(...).filter_map(...).map(...).
// Delay every predicate and transform until the consumer pulls an element.
export class MapFilters<T extends {}>{
  constructor(private readonly source:{next():T|null}){}
  map<A extends {}>(get:(x:T)=>A){
    const source=this.source;
    return {filter_map<B extends {}>(f:(x:A)=>B|null){
      return {map<C extends {}>(pick:(b:B)=>C):Pull<C>{
        function next(){
          for(;;){
            const item=source.next();
            if(item===null)return null;
            const mapped=f(get(item));
            if(mapped!==null)return pick(mapped);
          }
        }
        return {next,*[Symbol.iterator](){for(let item=next();item!==null;item=next())yield item;}};
      }};
    }};
  }
}
// This set is only for interned handles. A distinct object means a distinct
// identity, as in Interned::eq. It is not a general Eq implementation.
export class InternedSet<T extends object>{
  private readonly data=new Set<T>();
  static default<T extends object>(){return new InternedSet<T>()}
  static new<T extends object>(){return new InternedSet<T>()}
  insert(v:T){const n=this.data.size;this.data.add(v);return n!==this.data.size}
}
export class VectorList<T>{
  readonly data:T[]=[];
  push(t:T){this.data.push(t)}
  into_iter(){const data=this.data;return {collect(){return data}}}
}
export function smallvec<T>(){return new VectorList<T>()}

// Reverse slice cursors are consumed by extend(). Keep the mapper and
// filter_map slots distinct so Bun sees one callback per operation.
// Defer all row visits until consumption and avoid allocating a reversed
// copy, even for the per-element chains created by nested flat maps.
export class InlineVec<T extends {},const N extends number> extends VectorList<T>{
  truncate(n:number){if(this.data.length>n)this.data.splice(n)}
  pop(){return this.data.pop()??null}
  len(){return this.data.length}
  extend(iter:RevRows<T>){iter.append(this.data)}
}
export function singleVec<T extends {},const N extends number>(t:T){
  const out=new InlineVec<T,N>();out.push(t);return out
}
export class BorrowedRows<T>{
  constructor(private rows:readonly T[]){}
  iter(){return this}
  rev(){return new RevRows(this.rows)}
}
class RevRows<T>{
  constructor(private rows:readonly T[],private mapped?: (out:T[])=>void,private flat?: (out:T[])=>void){}
  extra:T|null=null
  chain(x:T|null){this.extra=x;return this}
  append(out:T[]){
    if(this.mapped)this.mapped(out)
    else if(this.flat)this.flat(out)
    else for(let i=this.rows.length;i>0;i--)out.push(this.rows.at(i-1)!)
    if(this.extra!==null)out.push(this.extra)
  }
}
export class MappedRows<T>{
  constructor(private rows:readonly T[]){}
  iter(){return this}
  rev(){
    const rows=this.rows
    return {map<U>(f:(t:T)=>U){
      return new RevRows<U>([],out=>{
        for(let i=rows.length;i>0;i--)out.push(f(rows.at(i-1)!))
      })
    }}
  }
}
export class FlatRows<T>{
  constructor(private rows:readonly T[]){}
  iter(){return this}
  rev(){
    const rows=this.rows
    return {filter_map<U>(f:(t:T)=>RevRows<U>|null){
      return {flatten(){
        return new RevRows<U>([],undefined,out=>{
          for(let i=rows.length;i>0;i--){
            const row=f(rows.at(i-1)!)
            if(row!==null)row.append(out)
          }
        })
      }}
    }}
  }
}

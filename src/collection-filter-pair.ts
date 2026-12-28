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
  insert(v:T){const n=this.data.size;this.data.add(v);return n!==this.data.size}
}
export class VectorList<T>{
  readonly data:T[]=[];
  push(t:T){this.data.push(t)}
  into_iter(){const data=this.data;return {collect(){return data}}}
}
export function smallvec<T>(){return new VectorList<T>()}

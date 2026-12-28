// Attach Rust's two trait dictionaries to the same borrowed value. Both
// methods use the original receiver, including for mutable iteration state.
import type {Nodes} from "./collections";

type Directed={readonly Node:number;num_nodes():number};
export type GraphIndex<G extends Directed>={Node:{"new"(n:number):G["Node"]}};
class View<T,N extends number>{
  declare Node:N;
  constructor(private self:T,private base:{num_nodes(v:T):number},private out:{successors(v:T,n:N):Nodes<N>}){}
  num_nodes(){return this.base.num_nodes(this.self);}
  successors(n:N){return this.out.successors(this.self,n);}
}
export function view<T,N extends number>(v:T,base:{num_nodes(v:T):number},out:{successors(v:T,n:N):Nodes<N>}){
  return new View(v,base,out);
}

export function* nodes<G extends Directed & {iter_nodes?():Iterable<G["Node"]>}>(g:G,key:GraphIndex<G>["Node"]){
  if(g.iter_nodes){yield* g.iter_nodes();return;}
  const n=g.num_nodes();
  for(let i=0;i<n;i++)yield key.new(i);
}

// Flatten an optional number iterator and then chain an optional number.
// Observing the first None retires the first iterator even if it is not fused.
class Chained<N extends number>{
  constructor(private first:Nodes<N>|null,private last:N|null){}
  by_ref(){return this;}
  *filter(test:(n:N)=>boolean){
    for(let n=this.next();n!==null;n=this.next())if(test(n))yield n;
  }
  *[Symbol.iterator](){
    for(let n=this.next();n!==null;n=this.next())yield n;
  }
  next(){
    if(this.first!==null){
      const value=this.first.next();
      if(value!==null)return value;
      this.first=null;
    }
    const value=this.last;
    this.last=null;
    return value;
  }
}
export function into_flat_iter<N extends number>(it:Nodes<N>|null){
  return {chain(last:N|null){return new Chained(it,last);}};
}

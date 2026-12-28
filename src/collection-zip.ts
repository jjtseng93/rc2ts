// Keep heterogeneous tuples in separate named slots. Both maps stay lazy
// until collect, with the left item evaluated before its matching right.
type Next<T>={readonly single:T};
export const zip_iter={once<T>(single:T){return {single}}};
class Collected<P,A,Q,B,T>{
  constructor(private readonly items:readonly P[],private readonly left:(item:P)=>A,private readonly right:Chained<Q,B>,private readonly combine:(left:A,right:B)=>T){}
  collect():T[]{
    const result:T[]=[];
    const items=this.items,r=this.right;
    let at=r.at;
    for(let i=0;i<items.length;i++){
        const a=this.left(items[i]);
        if(at<r.items.length){
            result.push(this.combine(a,r.pick(r.items[at++])));
        }else{
            if(at!==r.items.length)throw Error("zip_eq: unequal lengths");
            result.push(this.combine(a,r.tail.single));at++;
        }
    }
    if(at<r.items.length)r.pick(r.items[at]);
    if(at!==r.items.length+1)throw Error("zip_eq: unequal lengths");
    return result;
  }
}
class ZipEq<P,A,Q,B>{
  constructor(private readonly items:readonly P[],private readonly left:(item:P)=>A,private readonly right:Chained<Q,B>){}
  map<T>(f:(left:A,right:B)=>T){return new Collected(this.items,this.left,this.right,f)}
}
class Mapped<P,A>{
  constructor(private readonly items:readonly P[],private readonly left:(item:P)=>A){}
  zip_eq<Q,B>(right:Chained<Q,B>){return new ZipEq(this.items,this.left,right)}
}
class Chained<P,T>{
  constructor(readonly items:readonly P[],readonly at:number,readonly pick:(item:P)=>T,readonly tail:Next<T>){}
}
class Prefix<P,T>{
  constructor(private readonly items:readonly P[],private readonly start:number,private readonly f:(item:P)=>T){}
  chain(tail:Next<T>){return new Chained(this.items,this.start,this.f,tail)}
}
class Skip<P>{
  constructor(private readonly items:readonly P[],private readonly start:number){}
  map<T>(f:(p:P)=>T){return new Prefix(this.items,this.start,f)}
}
class Iter<P>{
  constructor(private readonly items:readonly P[]){}
  skip(start:number){
    if(!Number.isSafeInteger(start)||start<0)throw RangeError("invalid skip");
    return new Skip(this.items,Math.min(start,this.items.length));
  }
  map<T>(f:(item:P)=>T){return new Mapped(this.items,f)}
}
export class PairRows<T extends [unknown,unknown]>{
  private readonly items:{first:T[0],second:T[1]}[]=[];
  push(first:T[0],second:T[1]){this.items.push({first,second})}
  is_empty(){return this.items.length===0}
  iter(){return new Iter(this.items)}
}

// Borrowed Rust slices expose separate lanes to Bun. A numeric enum
// and an object payload retain their own types across the lazy callback.
class ZipMap<A,B,T extends {}>{
  private index=0;
  constructor(private left:readonly A[],private right:readonly B[],private fn:(a:A,b:B)=>T){}
  len(){return Math.min(this.left.length,this.right.length)-this.index;}
  next(){
    const i=this.index;
    if(i>=this.left.length||i>=this.right.length)return null;
    this.index++;
    return this.fn(this.left[i],this.right[i]);
  }
}
class Filter<A,B,T extends {}>{
  private index=0;
  constructor(private left:readonly A[],private right:readonly B[],private fn:(i:number,a:A,b:B)=>T|null){}
  next():T|null{
    while(this.index<this.left.length&&this.index<this.right.length){
      const i=this.index++;
      const result=this.fn(i,this.left[i],this.right[i]);
      if(result!==null)return result;
    }
    return null;
  }
}
class Enumerated<A,B>{
  constructor(private left:readonly A[],private right:readonly B[]){}
  filter_map<T extends {}>(fn:(i:number,a:A,b:B)=>T|null){
    return new Filter(this.left,this.right,fn);
  }
}
export class Zipped<A,B>{
  constructor(private left:readonly A[],private right:readonly B[]){}
  map<T extends {}>(fn:(a:A,b:B)=>T){return new ZipMap(this.left,this.right,fn);}
  for_each(f:(a:A,b:B)=>void){
    const pairs=this.map((a,b)=>{f(a,b);return true;});
    while(pairs.next()!==null){}
  }
  enumerate(){return new Enumerated(this.left,this.right);}
}

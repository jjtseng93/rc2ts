import {
  Preorder, Postorder, reachable, reachable_as_bitset, reverse_postorder, postorder,
  mono_reachable, mono_reachable_as_bitset, mono_reachable_reverse_postorder,
} from "../output/rustc_middle/src/mir/traversal";
import type {Instance, Body, BasicBlockData, Iterator} from "../output/rustc_middle/src/mir/traversal.imports";
import {SliceView} from "../src/collection-bi";

class Cx{
  constructor(readonly skip:boolean){}
}
class Targets{
  private lo=0;
  private hi:number;
  constructor(private values:number[]){this.hi=values.length;}
  next(){return this.lo<this.hi?this.values[this.lo++]:null;}
  next_back(){return this.lo<this.hi?this.values[--this.hi]:null;}
  *[Symbol.iterator](){while(this.lo<this.hi)yield this.values[this.lo++];}
}
class Term{
  constructor(readonly edges:number[]){}
  successors(){return new Targets(this.edges);}
}
class Data implements BasicBlockData<Cx>{
  readonly terminator:Term;
  constructor(edges:number[],private conditional:boolean){this.terminator=new Term(edges);}
  mono_successors(cx:Cx,instance:Instance<Cx>){
    if(cx.skip&&this.conditional&&instance.def===cx)return new Targets([this.terminator.edges[0]]);
    return this.terminator.successors();
  }
}
class Input implements Body<Cx>{
  readonly basic_blocks=this;
  cache:SliceView<number>|null=null;
  reads=0;
  constructor(private rows:Data[]){}
  len(){return this.rows.length;}
  at(index:number){
    this.reads++;
    if(index<0||index>=this.rows.length)throw RangeError("block");
    const row=this.rows.at(index);if(!(row instanceof Data))throw TypeError();return row;
  }
  reverse_postorder():SliceView<number>{
    if(this.cache===null){
      const po=Postorder.new<Cx>(this,0,null);
      const rpo:number[]=[];
      for(let bb=po.next();bb!==null;bb=po.next())rpo.push(bb);
      this.cache=new SliceView(rpo.reverse());
    }
    return this.cache;
  }
}
function order(iter:Iterator<readonly [number,BasicBlockData<Cx>]>){
  const blocks:number[]=[];
  for(let row=iter.next();row!==null;row=iter.next())blocks.push(Number(row[0]));
  return blocks.join(",");
}
function doubleOrder(iter:ReturnType<typeof postorder<Cx>>){
  const blocks:number[]=[];
  while(iter.len()>0)blocks.push(Number(iter.next()![0]));
  if(iter.next_back()!==null)throw Error("iterator not exhausted");
  return blocks.join(",");
}
function monoOrder(iter:ReturnType<typeof mono_reachable<Cx>>){
  const blocks:number[]=[];
  for(let row=iter.next();row!==null;row=iter.next()){
    const block=Number(row[0]);
    if(!iter.visited.contains(block))throw Error("yielded before visiting");
    blocks.push(block);
  }
  return blocks.join(",");
}
const body=new Input([new Data([1,2],true),new Data([3],false),new Data([3,4],false),new Data([1],false),new Data([],false),new Data([],false)]);
const cx=new Cx(true),instance={def:cx,args:[]};
const pre=Preorder.new<Cx>(body,0);
console.log(body.reads,pre.size_hint().join());
console.log(String(pre.next()?.[0]),body.reads);
let copy=pre.clone();
console.log(order(pre),order(copy),order(reachable<Cx>(body)));
const po=Postorder.new<Cx>(body,0,null);
console.log(po.size_hint().join(),po.next(),po.next());
const iter=reverse_postorder<Cx>(body);
const before=body.reads;
console.log(iter.len(),String(iter.next_back()?.[0]),String(iter.next()?.[0]),body.reads-before,iter.size_hint().join());
console.log(doubleOrder(iter.rev()),doubleOrder(postorder<Cx>(body)));
console.log(monoOrder(mono_reachable(body,cx,instance)));
console.log([...mono_reachable_reverse_postorder(body,cx,instance)].join());
console.log([...reachable_as_bitset<Cx>(body).iter()].join(),[...mono_reachable_as_bitset(body,cx,instance).iter()].join());
// All three orderings must de-duplicate back edges and cross bit-set words.
const many:Data[]=[];
for(let i=0;i<130;i++)many.push(new Data(i===129?[64,64]:[i+1,i+1],false));
const chain=new Input(many);
console.log(order(Preorder.new<Cx>(chain,128)).split(",").length,
  monoOrder(mono_reachable(chain,cx,instance)).split(",").length,
  doubleOrder(postorder<Cx>(chain)).split(",").length);

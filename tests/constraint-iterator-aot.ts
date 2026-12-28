import {Normal,Reverse,ConstraintGraph} from "../output/rustc_borrowck/src/constraints/graph";
import {RegionVid as V,type OutlivesConstraintIndex as Idx,type OutlivesConstraint} from "../output/rustc_borrowck/src/constraints/graph.imports";
import {post_order_from} from "../output/rustc_data_structures/src/graph/iterate/mod";

const r=(i:number)=>V.from_usize(i);
type Edge=OutlivesConstraint<"arena">;
class Rows {
  constructor(readonly raw:Edge[]){}
  len(){return this.raw.length;}
  iter_enumerated(){return this;}
  *rev(){
    for(let i=this.raw.length-1;i>=0;i--)yield {index:i as Idx,value:this.raw[i]};
  }
}
class Constraints {
  readonly outlives:Rows;
  constructor(readonly raw:Edge[]){this.outlives=new Rows(raw);}
}
function edge(a:number,b:number){return {sup:r(a),sub:r(b)};}
const input=new Constraints([edge(1,2),edge(1,3),edge(2,0),edge(3,2),edge(2,1)]);
const f=ConstraintGraph.new(new Normal(),input,4);
const b=ConstraintGraph.new(new Reverse(),input,4);
if(!f.is_normal()||b.is_normal())throw Error("direction");
input.raw.push(edge(1,0));
const forward=f.region_graph(input,r(0));
const backward=b.region_graph(input,r(0));
if(forward.num_nodes()!==4)throw Error("node count");
const all=forward.successors(r(0));
if(all.next()!==0||all.next()!==1||all.next()!==2||all.next()!==3||all.next()!==null)throw Error("static");
const next=forward.successors(r(1));
const rev=backward.successors(r(2));
if(next.next()!==2||rev.next()!==1||next.next()!==3||rev.next()!==3)throw Error("interleaved cursors");
if(next.next()!==null||next.next()!==null||rev.next()!==null)throw Error("snapshot");
if(backward.successors(r(0)).next()!==2)throw Error("reverse static");
const edges=f.outgoing_edges_from_graph(r(1),input);
if(edges.next()!==input.raw[0]||edges.next()!==input.raw[1]||edges.next()!==null)throw Error("direct");
console.log(Array.from(post_order_from(forward,r(1))).join(""),Array.from(post_order_from(backward,r(0))).join(""));

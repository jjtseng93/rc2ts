import {RetainedDepGraph} from "../output/rustc_middle/src/dep_graph/retained";
import type {DepNodeIndex,DepNode} from "../output/rustc_middle/src/dep_graph/retained.imports";
class Node implements DepNode{
  readonly key_fingerprint:readonly [bigint,bigint];
  constructor(readonly kind:number,a:bigint,b:bigint){this.key_fingerprint=[a,b];}
  debug(){return String(this.kind);}
}
const first=new Node(1,1n,2n),second=new Node(2,1n,2n),third=new Node(1,1n,3n);
const i=(n:number)=>n as DepNodeIndex;
const graph=RetainedDepGraph.new(6);
graph.push(i(5),first,[i(3)]);
graph.push(i(3),second,[i(1)]);
graph.push(i(1),third,[i(3)]);
const nodes=graph.nodes(),edges=graph.edges();
if(nodes[0]!==third||nodes[1]!==second||nodes[2]!==first||nodes.length!==3)throw Error("nodes");
if(edges[0][0]!==first||edges[1][1]!==third||edges[2][1]!==second)throw Error("edges");
const missing=graph.transitive_predecessors(new Node(1,0n,2n));
if(missing.length)throw Error("missing");
const order=graph.transitive_predecessors(new Node(2,1n,2n));
if(order.length!==3||order[0]!==second||order[1]!==first||order[2]!==third)throw Error("DFS order");
console.log(nodes.length,edges.length,order.length,missing.length);

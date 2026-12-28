import {List,newtype_index} from "../src/collections";
import {VecGraph} from "../output/rustc_data_structures/src/graph/vec_graph/mod";
import {DepthFirstSearch} from "../output/rustc_data_structures/src/graph/iterate/mod";
import {ReversedGraph} from "../output/rustc_data_structures/src/graph/reversed";
const key=newtype_index<number>(0xffffff00);
const g=VecGraph.new(5,new List<[number,number]>([[0,1],[1,2],[3,2]]),key,true);
class TwoWay {
  declare Node:number;
  num_nodes(){return g.num_nodes();}
  predecessors(n:number){return g.predecessors(n).iter().cloned();}
  successors(n:number){return g.successors(n).iter().cloned();}
}
const r=ReversedGraph.new(new TwoWay());
const a=ReversedGraph.implGraph<TwoWay>(),b=ReversedGraph.implSucc<TwoWay>(),c=ReversedGraph.implPred<TwoWay>();
class Reverse{
  constructor(private self:typeof r,private base:typeof a,private out:typeof b){}
  declare Node:number;
  num_nodes(){return this.base.num_nodes(this.self);}
  successors(n:number){return this.out.successors(this.self,n);}
}
console.log(a.num_nodes(r),[...b.successors(r,2)].join(","),[...c.predecessors(r,0)].join(","));
const dfs=DepthFirstSearch.new(new Reverse(r,a,b));
dfs.push_start_node(2);
dfs.complete_search();
console.log(dfs.visited(0),dfs.visited(3),dfs.visited(4));

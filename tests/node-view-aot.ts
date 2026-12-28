import {List,newtype_index} from "../src/collections";
import {VecGraph} from "../output/rustc_data_structures/src/graph/vec_graph/mod";
import {impl,implGraph,implStart,implSucc} from "../output/rustc_mir_transform/src/coverage/counters/balanced_flow";
const key=newtype_index<number>(0xffffff00);
const g=VecGraph.new(7,new List<[number,number]>([[0,1],[1,2],[1,3],[3,4],[4,5],[5,4],[6,3],[0,6]]),key,true);
class Graph {
  declare Node:number;
  num_nodes(){return g.num_nodes();}
  start_node(){return 0;}
  predecessors(n:number){return g.predecessors(n).iter().cloned();}
  successors(n:number){return g.successors(n).iter().cloned();}
}
const flow=impl<Graph>({Node:key}),d=new implGraph<Graph>(),s=new implStart<Graph>(),out=new implSucc<Graph>();
const view=flow.for_graph(new Graph(),n=>n===6);
console.log(d.num_nodes(view),s.start_node(view),view.sink,[...view.sink_edge_nodes.iter()].join(","));
for(let n=0;n<d.num_nodes(view);n++)console.log(n,[...out.successors(view,n)].join(","));

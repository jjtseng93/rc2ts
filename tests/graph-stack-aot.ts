import {Sccs,Graph,type Annotation,type Annotations} from "../output/rustc_data_structures/src/graph/scc/mod"
import {VecGraph,Successors} from "../output/rustc_data_structures/src/graph/vec_graph/mod"
import {List,Usize} from "../src/collections"

class Max implements Annotation{
    constructor(public max:number){}
    copy(){return new Max(this.max) as this}
    update_scc(other:Max){if(!(other instanceof Max))throw TypeError("annotation mismatch");this.max=Math.max(this.max,other.max)}
    update_reachable(other:Max){if(!(other instanceof Max))throw TypeError("annotation mismatch");this.max=Math.max(this.max,other.max)}
}
class Maxes implements Annotations<number>{
    declare readonly SccIdx:number
    declare readonly Ann:Max
    readonly counts:number[]=[]
    new(node:number){return new Max(9-node)}
    annotate_scc(i:number,x:Max){if(!(x instanceof Max))throw TypeError("annotation mismatch");this.counts.push(x.max)}
}
let graph=VecGraph.new(7,new List<[number,number]>([[0,1],[0,2],[1,2],[2,1],[2,3],[3,3],[3,4],[5,1],[4,6],[6,4]]),Usize,false)
let input=new Successors(graph)
let scc=Sccs.new(input,Usize)
let maxes=new Maxes()
let annot=Sccs.new_with_annotation(input,maxes,Usize)
console.log(scc.num_sccs(),scc.num_nodes(),scc.num_edges(),scc.scc(2))
for (let i of scc.all_sccs()) console.log(i,scc.successors(i).join(","),maxes.counts.at(Number(i)))
for(let i=0;i<7;i++)console.log(scc.scc(i),annot.scc_indices().at(i))
let rev=scc.reverse()
console.log(rev.num_nodes(),rev.num_edges())
let condensed=new Graph(scc)
console.log(condensed.num_nodes(),condensed.successors(scc.scc(0)).next())

import {prepare_bcb_counters_data,transcribe_counters} from "../output/rustc_mir_transform/src/coverage/counters";
import {make_node_counters} from "../output/rustc_mir_transform/src/coverage/counters/node_flow";
import {BasicCoverageBlock as B,debug} from "../output/rustc_mir_transform/src/coverage/counters.api";
import {dominators} from "../output/rustc_data_structures/src/graph/dominators/mod";
import {DenseBitSet,Iterator} from "../src/collections";

const b=B.from_usize;
export class Graph {
    declare Node:B;
    readonly successor_rows=[[b(1),b(2)],[b(3)],[b(3)],[b(4),b(5)],[b(3)],[]];
    readonly predecessor_rows=[[],[b(0)],[b(0)],[b(1),b(2),b(4)],[b(3)],[b(3)]];
    readonly dom=dominators(this);
    start_node(){return b(0);}
    num_nodes(){return this.successor_rows.length;}
    successors(i:B){return new Iterator(this.successor_rows[i>>>0]);}
    predecessors(i:B){return new Iterator(this.predecessor_rows[i>>>0]);}
    at(i:B){return {is_out_summable:this.successor_rows[i>>>0].length>0};}
    dominates(a:B,n:B):boolean{return this.dom.dominates(a,n);}
    cmp_in_dominator_order(a:B,n:B){return a-n;}
}
export function run(){
    let graph=new Graph();
    let data=prepare_bcb_counters_data(graph);
    let old=make_node_counters(data.node_flow_data,data.priority_list);
    const needs=DenseBitSet.new_filled<B>(graph.num_nodes()),seen=DenseBitSet.new_filled<B>(graph.num_nodes());
    let counters=transcribe_counters(old,needs,seen);
    let terms:string[]=[];
    for(let i=0;i<counters.node_counters.length;i++){let term=counters.node_counters[i>>>0];terms.push(term===null?"-":debug(term));}
    return data.priority_list.join(",")+";"+counters.next_counter_id+";"+counters.expressions.length+";"+terms.join(",");
}
if(import.meta.main)console.log(run());

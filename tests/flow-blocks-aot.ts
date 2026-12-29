import { BasicBlocks, CfgCache, Encodable, Decodable, StableHash, impl, traversal } from "../output/rustc_middle/src/mir/basic_blocks";
import {IndexVec,Iterator,view} from "../output/rustc_middle/src/mir/basic_blocks.graph";
import {Arc} from "../src/collections";

class Term {
    constructor(readonly targets:number[]){}
    successors(){return new Iterator(this.targets);}
}
class Block {
    statements:object[]=[];
    is_cleanup=false;
    readonly terminator;
    constructor(...targets:number[]){this.terminator=new Term(targets);}
    mono_successors(){return this.terminator.successors();}
}
export function verify(){
    const raw=IndexVec.new<Block>();
    for(const b of [new Block(1,2),new Block(3),new Block(3),new Block(3),new Block()])raw.push(b);
    const graph=BasicBlocks.new<unknown>(raw),d=graph.dominators(),before=graph.cfg_cache();
    const predecessors=graph.predecessors().at(3).iter();
    const order=graph.reverse_postorder();
    if(!d.dominates(0,3)||d.dominates(1,3)||order.length!==4||predecessors.next()!==1||predecessors.next()!==2||predecessors.next()!==3||predecessors.next()!==null)throw Error("branches");
    if(graph.dominators()!==d||graph.reverse_postorder()!==order||impl.implDeref().deref(graph)!==raw)throw Error("cache");
    graph.as_mut_preserves_cfg().at(0).statements.push({});
    if(graph.dominators()!==d)throw Error("retained");
    graph.as_mut().push(new Block());
    const after=graph.cfg_cache();
    if(Arc.ptr_eq(before,after)||graph.dominators()===d||view(graph,impl).num_nodes()!==6)throw Error("cache invalidation");
    let rejected=false;
    try{CfgCache.predecessors(before,graph);}catch{rejected=true;}
    if(!rejected)throw Error("incorrect graph owner");
    before.release();after.release();
    const single=graph.cache;
    graph.invalidate_cfg_cache();
    if(graph.cache!==single||single.value.dominators.get()!==null)throw Error("unique cache");
    let badIndex=false;
    try{graph.basic_blocks.at(-1);}catch{badIndex=true;}
    if(!badIndex)throw Error("negative index");
    const cache=Decodable.decode({});
    Encodable.encode(cache,{});StableHash.stable_hash(cache,{},{});
    if(!(cache instanceof CfgCache)||traversal.fold_with(cache,{})!==cache)throw Error("cache format");
    return order.join(",")+" "+d.dominates(1,1);
}
if(import.meta.main)console.log(verify());

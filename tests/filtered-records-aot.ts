import {extract_raw_spans_from_mir} from "../output/rustc_mir_transform/src/coverage/from_mir";
import type {Statement,Span,PointKind,BasicCoverageBlock} from "../output/rustc_mir_transform/src/coverage/@from_mir";
import {ItemLocalId} from "../src/hir-id";
import {ScopedSet,ScanRows} from "../src/collections";

function hir(owner:number,id:number){
  return {owner:{def_id:{local_def_index:owner}},local_id:new ItemLocalId(id)};
}
function point(tag:PointKind["tag"],owner:number,id:number,span:number):Statement<unknown>{
  const point_kind={tag,outcome:true},hir_id=hir(owner,id);
  return {kind:{tag:"Coverage",Coverage:{tag:"Point",Point:{point_kind,hir_id}}},
    source_info:{span:span as unknown as Span}};
}

const nodes_to_ignore=new ScopedSet();
nodes_to_ignore.insert(hir(1,2));
const a=new ScanRows<Statement<unknown>>(),b=new ScanRows<Statement<unknown>>();
a.push(point("Expr",1,1,40));
a.push(point("ImplicitElse",1,2,30));
a.push(point("FunctionEnd",2,2,80));
a.push(point("BranchOutcome",2,2,13));
a.push({kind:{tag:"Nop"},source_info:{span:999 as unknown as Span}});
const counter={tag:"VirtualCounter" as const,VirtualCounter:{bcb:0}};
a.push({kind:{tag:"Coverage",Coverage:counter},source_info:{span:99 as unknown as Span}});
b.push(point("ImplicitElse",1,5,1));

class Node{constructor(public basic_blocks:number[]){}}
class Block{constructor(public statements:ScanRows<Statement<unknown>>){}}
class Graph{
  constructor(private readonly bcbs:Node[]){}
  iter_enumerated(){
    const pairs:[BasicCoverageBlock,Node][]=[];
    for(let i=0;i<this.bcbs.length;i++)pairs.push([i as BasicCoverageBlock,this.bcbs[i]]);
    return pairs;
  }
}
const graph=new Graph([new Node([1]),new Node([0,1])]);
const result=extract_raw_spans_from_mir({basic_blocks:[new Block(a),new Block(b)]},{nodes_to_ignore},graph);
for(const x of result.iter())console.log(x.bcb,x.raw_span);

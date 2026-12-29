import type {RecordIndex} from "./record-index";
import type {Directives} from "./use";
import {need} from "./traversal-model";
import {signature} from "./lint-handler";
import {binding} from "./flow-bindings";

// Graph references are borrowed from the instrumentation pass. Both the
// graph-balancing wrapper and the spanning-tree reduction must be translated.
export function counterInputs(ctx:RecordIndex,d:Directives){
  const s=ctx.scope,b=binding(s,"BalancedFlowGraph","struct").owner,f=binding(s,"NodeCounters","struct").owner;
  const g=binding(s,"CoverageGraph","struct").owner,c=binding(s,"CovTerm","enum").owner;
  const names=new Set(["std::cmp::Ordering","either::Either","itertools::Itertools","rustc_data_structures::fx::FxHashMap",
    "rustc_data_structures::fx::FxIndexMap","rustc_data_structures::graph::DirectedGraph","rustc_index::IndexVec","rustc_index::bit_set::DenseBitSet"]);
  for(const [owner,items] of [[b,["BalancedFlowGraph"]],[g,["BasicCoverageBlock","CoverageGraph"]],
    [f,["CounterTerm","NodeCounters","NodeFlowData","node_flow_data_for_balanced_graph"]],[c,["CounterId","CovTerm","Expression","ExpressionId","Op"]]] as const){
    for(const item of items)names.add((owner===c?owner.id:owner.id.replace(/^[^:]+/,"crate"))+"::"+item);
  }
  for(const u of d.uses)need(!u.vis&&!u.glob&&!u.extern&&u.local===u.path.at(-1)&&names.delete(u.path.join("::")),"counter import "+u.local);
  need(!names.size&&!d.modules.length&&b===s.child("balanced_flow")&&f===s.child("node_flow")&&g.parent?.()===s.parent?.(),"counter module imports");
  const it=s.find(["Itertools"]),either=s.find(["Either"]);
  need(it&&(it.external==="itertools::Itertools"||it.kind==="trait"&&it.owner.id==="itertools"&&it.owner.registry?.startsWith("itertools-")),"partition map");
  need(either?.kind==="enum"&&either.owner.registry?.startsWith("either-"),"partition sides");
  const set=binding(s,"DenseBitSet","struct").owner;
  signature(set,"pub fn domain_size(&self)->usize");
  signature(set,"pub fn iter(&self)->BitIter<'_,T>");
  signature(g,"pub(crate) successors:IndexVec<BasicCoverageBlock,Vec<BasicCoverageBlock>>,");
  signature(g,"pub(crate) fn dominates(&self,dom:BasicCoverageBlock,node:BasicCoverageBlock)->bool");
  signature(g,"pub(crate) fn cmp_in_dominator_order(&self,a:BasicCoverageBlock,b:BasicCoverageBlock,)->Ordering");
  signature(g,"impl Index<BasicCoverageBlock> for CoverageGraph");
  // The reduction consumes all real edges and an optional synthetic sink.
  // Only an immutable slice iterator admits a snapshot in the adapter.
  signature(g,"impl graph::Successors for CoverageGraph");
  signature(g,"fn successors(&self,node:Self::Node)->impl Iterator<Item=Self::Node>{self.successors[node].iter().copied()}");
  signature(binding(s,"DirectedGraph","trait").owner,
    "fn iter_nodes(&self,)->impl Iterator<Item=Self::Node>+DoubleEndedIterator+ExactSizeIterator{(0..self.num_nodes()).map(<Self::Node as Idx>::new)}");
  signature(g,"impl graph::Predecessors for CoverageGraph");
  signature(g,"pub(crate) is_out_summable:bool,");
  signature(c,"pub enum CovTerm{Zero,Counter(CounterId),Expression(ExpressionId),}");
  signature(c,"pub enum Op{Subtract,Add,}");
  signature(c,"pub struct Expression{pub lhs:CovTerm,pub op:Op,pub rhs:CovTerm,}");
  signature(f,"pub(crate) counter_terms:IndexVec<Node,Vec<CounterTerm<Node>>>,");
  const terms=ctx.load(c),wrapper=ctx.load(b),flow=ctx.load(f);
  need(terms?.includes("export type CovTerm = Variant<")&&terms.includes("impl.Debug_forCovTerm"),"counter variants");
  need(wrapper?.includes("export class implSucc<")&&wrapper.includes("export class implGraph<")&&wrapper.includes("for_graph("),"balanced graph");
  need(flow?.includes("export function node_flow_data_for_balanced_graph<")&&flow.includes("export interface NodeCounters<"),"graph reduction");
  const data=ctx.link(c,c.id),balanced=ctx.link(b);
  ctx.provide(s,"api",`
import * as b from "${balanced}";
import {type Nodes,Iterator,type IndexVec as Table} from "@rc2ts/collections";
import {impl,BasicCoverageBlock as B,type CounterId,type ExpressionId,type CovTerm as Term,type Expression} from "${data}";
export {BasicCoverageBlock,CounterId,ExpressionId,type Expression,Op} from "${data}";
export {DenseBitSet,Ordering,Ord,type usize,type Vec,None} from "@rc2ts/collections";

export type Option<T>=T|null;
export interface CoverageGraph {
    readonly Node:B;
    num_nodes():number;
    start_node():B;
    successors(n:B):Nodes<B>;
    predecessors(n:B):Nodes<B>;
    at(n:B):{is_out_summable:boolean};
    successor_rows:readonly (readonly B[])[];
    dominates(dom:B,node:B):boolean;
    cmp_in_dominator_order(a:B,b:B):number;
}
export type BalancedFlowGraph<G extends CoverageGraph>=b.BalancedFlowGraph<G>;
export const BalancedFlowGraph=b.impl<CoverageGraph>({Node:{new:B.from_usize}});
const base=new b.implGraph<CoverageGraph>(),out=new b.implSucc<CoverageGraph>();
class Graph{
    declare Node:B;
    constructor(private value:BalancedFlowGraph<CoverageGraph>){}
    num_nodes(){return base.num_nodes(this.value);}
    nodes(){return Array.from({length:this.num_nodes()},(_,i)=>B.from_usize(i));}
    successors(n:B){return new Iterator([...out.successors(this.value,n)]);}
}
export function view(value:BalancedFlowGraph<CoverageGraph>){return new Graph(value);}
export type CovTerm=Term;
export const CovTerm={
    Zero:{tag:"Zero"} as const,
    Counter(Counter:CounterId):Term{return {tag:"Counter",Counter};},
    Expression(Expression:ExpressionId):Term{return {tag:"Expression",Expression};},
};
class Text{
    value="";
    write_str(s:string){this.value+=s;return {ok:true,value:undefined} as const;}
    debug_tuple(name:string){return {field:(n:number)=>({finish:()=>this.write_str(name+"("+n+")")})};}
}
export function debug(x:Term){
    const out=new Text();
    impl.Debug_forCovTerm(x,out);
    return out.value;
}
function termKey(x:Term){return x.tag==="Zero"?"z":x.tag==="Counter"?"c"+x.Counter:"e"+x.Expression;}
export type IndexVec<I,T>=Table<I,T>;
export const IndexVec={
    replace<I extends number,T>(data:Table<I,T>,n:I,v:T){const i=n>>>0;if(i>=data.length)throw RangeError("index out of bounds");return data.splice(i,1,v)[0];},
    new<I,T>():Table<I,T>{return [];},
    from_elem_n<I,T>(empty:null,n:number):Table<I,T|null>{const a:(T|null)[]=[];for(let i=0;i<n;i++)a.push(empty);return a;},
    from_fn_n<I extends number,T>(f:(n:I)=>T,n:number):Table<I,T>{B.from_usize(n);return Array.from({length:n},(_,i)=>f(i as I));},
};
class Entry<K,V extends {}>{
    constructor(private map:Map<K,V>,private key:K){}
    or_insert_with(f:()=>V){
        let value=this.map.get(this.key);
        if(value===undefined){value=f();this.map.set(this.key,value);}
        return value;
    }
}
export type FxIndexMap<K,V>=Map<K,V>;
export const FxIndexMap={default<K,V>(){return new Map<K,V>();}};
export class FxHashMap<K extends Expression,V extends Term>{
    static default<K extends Expression,V extends Term>(){return new FxHashMap<K,V>();}
    private map=new Map<string,V>();
    entry(key:K){return new Entry(this.map,termKey(key.lhs)+":"+key.op+":"+termKey(key.rhs));}
}
`.trimStart());
  return {api:ctx.relative(s,"api"),flow:ctx.link(f)};
}

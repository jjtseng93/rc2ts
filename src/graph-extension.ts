// Keep graph augmentation, traversal, and the synthetic-edge cases at the
// Rust call site. Trait dictionaries have independent receiver bounds.
import {implementationItems} from "./associated-impl-syntax";
import {binding} from "./flow-bindings";
import {graphEdges} from "./graph-forwarding";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

function contracts(ctx:RecordIndex,a:Capture){
  const s=ctx.scope,g=binding(s,"graph","mod").owner.child("graph");
  need(g&&sameBinding(graphEdges(g),binding(s,"Idx","trait")),"graph index");
  signature(g,"pub trait StartNode:DirectedGraph{fn start_node(&self)->Self::Node;}");
  signature(g,"pub trait ControlFlowGraph:DirectedGraph+StartNode+Predecessors+Successors{}");
  signature(g,"impl<T> ControlFlowGraph for T where T:DirectedGraph+StartNode+Predecessors+Successors{}");
  const refs=g.child("reference");
  signature(refs,"impl<'graph,G:DirectedGraph> DirectedGraph for &'graph G{type Node=G::Node;fn num_nodes(&self)->usize{(**self).num_nodes()}}");
  signature(refs,"impl<'graph,G:Predecessors> Predecessors for &'graph G{fn predecessors(&self,node:Self::Node)->impl Iterator<Item=Self::Node>{(**self).predecessors(node)}}");
  const b=binding(s,"DenseBitSet","struct").owner;
  need(b.id==="rustc_index::bit_set","dense node set");
  signature(b,"pub fn new_empty(domain_size:usize)->DenseBitSet<T>{");
  signature(b,"pub fn contains(&self,value:T)->bool{");
  signature(b,"pub fn insert(&mut self,value:T)->bool{");
  signature(b,`pub fn union_not(&mut self,other:&DenseBitSet<T>){
    assert_eq!(self.domain_size,other.domain_size);
    update_words(&mut self.words,&other.words,|a,b|a|!b);
    self.clear_excess_bits();
  }`);
  const search=binding(s,"DepthFirstSearch","struct").owner,reverse=binding(s,"ReversedGraph","struct").owner;
  need(search===g.child("iterate")&&reverse===g.child("reversed"),"graph algorithms");
  const dfs=ctx.load(search),rev=ctx.load(reverse);
  need(dfs?.includes("export class DepthFirstSearch<")&&["new","complete_search","push_start_node","visited_set"].every(n=>dfs.includes(n+(n==="new"?"<":"("))),"graph traversal");
  need(rev?.includes("export const ReversedGraph = {")&&rev.includes("implGraph<")&&rev.includes("implSucc<")&&
    rev.includes(".predecessors("),"graph reversal");
  need(s.primitive("usize")&&s.primitive("bool")&&["Iterator","Fn","Some","None"].every(k=>s.prelude(k)),"graph prelude");
  const path=ctx.link(reverse),local=ctx.relative(s);
  const types=ctx.inputs(s,`import type { Nodes } from "@rc2ts/collections";
interface Graph {
    readonly Node: number;
    num_nodes(): number;
    iter_nodes?(): Iterable<this["Node"]>;
}
interface Start extends Graph { start_node(): this["Node"] }
interface Out extends Graph { successors(n: this["Node"]): Nodes<this["Node"]> }
interface In extends Graph { predecessors(n: this["Node"]): Nodes<this["Node"]> }
type Key<T> = T extends { ${typeName(a.value)}: infer G } ? Node<G> : never;
export type Node<G> = (G & Graph)["Node"];
export type ControlFlowGraph = Start & In & Out;
export type DirectedGraph<T = never> = [T] extends [never] ? Graph : { num_nodes(self: T): number };
export type StartNode<T = never> = [T] extends [never] ? Start : { start_node(self: T): Key<T> };
export type Successors<T = never> = [T] extends [never] ? Out : { successors(self: T, n: Key<T>): Nodes<Key<T>> };
import type { ${typeName(a.wrapper)} as Wrapper } from ${JSON.stringify(local)};
export type Base<G> = Wrapper<G & Graph>;
export type Entry<G> = Wrapper<G & Start>;
export type Outgoing<G> = Wrapper<G & Start & Out>;
`);
  ctx.provide(s,"api",`import { view as dispatch } from "@rc2ts/collections";
import type { ReversedGraph } from ${JSON.stringify(path)};
import type { ControlFlowGraph } from ${JSON.stringify(types)};
export type { Node } from ${JSON.stringify(types)};
export { type GraphIndex as Idx, DenseBitSet, usize, type Nodes as Iterator, type bool, None, Some, into_flat_iter, nodes as iter_nodes } from "@rc2ts/collections";
export function view<G extends ControlFlowGraph>(value: ReversedGraph<G>, traits: typeof ReversedGraph) {
    return dispatch(value, traits.implGraph<G>(), traits.implSucc<G>());
}
`);
  return {types,path,dfs:ctx.link(search),api:ctx.relative(s,"api")};
}

export function graphExtension(tokens:Row,get:()=>RecordIndex){
  if(!["DepthFirstSearch","ReversedGraph","union_not","into_flat_iter"].every(k=>tokens.includes(k)))return;
  const plan=implementationItems(tokens,["struct","impl"]);
  if(!plan||plan.items.length!==5)return;
  const [record,make,base,start,out]=plan.items,a:Capture=Object.create(null);
  if(!shape(record.d.row,`pub(crate) struct @wrapper<@g:graph::DirectedGraph>{
    @value:@g,@set:DenseBitSet<@g::Node>,pub(crate) @extra:@g::Node,
  }`,a)||!shape(make.d.row,`impl<@g:graph::DirectedGraph> @wrapper<@g>{
    pub(crate) fn @factory(@value:@g,@force:impl Fn(@g::Node)->bool)->Self where @g:graph::ControlFlowGraph,{
      let mut @set=DenseBitSet::new_empty(@value.num_nodes());
      let mut @dfs=DepthFirstSearch::new(ReversedGraph::new(&@value));
      for @n in @value.iter_nodes(){
        if @force(@n)||@value.successors(@n).next().is_none(){
          @set.insert(@n);
          @dfs.push_start_node(@n);
        }
      }
      @dfs.complete_search();
      @set.union_not(@dfs.visited_set());
      let @extra=@g::Node::new(@value.num_nodes());
      @wrapper{@value,@set,@extra}
    }
  }`,a)||!shape(base.d.row,`impl<@g> graph::DirectedGraph for @wrapper<@g> where @g:graph::DirectedGraph,{
    type Node=@g::Node;
    fn num_nodes(&self)->usize{self.@extra.index()+1}
  }`,a)||!shape(start.d.row,`impl<@g> graph::StartNode for @wrapper<@g> where @g:graph::StartNode,{
    fn start_node(&self)->Self::Node{self.@value.start_node()}
  }`,a)||!shape(out.d.row,`impl<@g> graph::Successors for @wrapper<@g> where @g:graph::StartNode+graph::Successors,{
    fn successors(&self,@key:Self::Node)->impl Iterator<Item=Self::Node>{
      let @edges;
      let @link;
      if @key==self.@extra{
        @edges=None;
        @link=Some(self.@value.start_node());
      }else{
        @edges=Some(self.@value.successors(@key));
        @link=self.@set.contains(@key).then_some(self.@extra);
      }
      @edges.into_flat_iter().chain(@link)
    }
  }`,a))return;
  const names=new Set(["graph","DepthFirstSearch","ReversedGraph","Idx","DenseBitSet"]),ctx=get(),s=ctx.scope;
  for(const u of plan.groups.flat()){
    if(u.glob||!names.delete(u.local)||!sameBinding(s.find(u.path),binding(s,u.local)))return;
  }
  if(names.size)return;
  const {types,path,dfs,api}=contracts(ctx,a);
  const lines=[...plan.notes(1),
    'import * as graph from '+JSON.stringify(types),
    'import { DepthFirstSearch } from '+JSON.stringify(dfs),
    'import { ReversedGraph } from '+JSON.stringify(path),
    'import { Idx, DenseBitSet, Node, usize, Iterator, bool, None, Some, into_flat_iter, iter_nodes, view } from '+JSON.stringify(api)];
  const add=(text:string)=>lines.push(substitute(text,a));
  const emit=(entry:typeof record,n:string,depth=0)=>{
    const i=n?entry.d.row.indexOf(n):entry.d.row.length-2;
    need(i>=0,"graph statement");
    lines.push(...plan.notes(entry.at+i+1).map(c=>"    ".repeat(depth)+c));
  };
  lines.push("");
  emit(record,"");
  add(`export type @wrapper<@g extends graph.DirectedGraph> = {
    @value: @g,
    @set: DenseBitSet<Node<@g>>,
    @extra: Node<@g>,
}

export function impl<@g extends graph.ControlFlowGraph>(@g: Idx<@g>) {
    return {`);
  emit(make,"fn",2);
  add(`        @factory(@value: @g, @force: (node: Node<@g>) => bool): @wrapper<@g> {
            let @set = DenseBitSet.new_empty<Node<@g>>(@value.num_nodes())
            let @dfs = DepthFirstSearch.new(view(ReversedGraph.new(@value), ReversedGraph))`);
  emit(make,"for",3);
  add(`            for (const @n of iter_nodes(@value, @g.Node)) {
                if (@force(@n) || @value.successors(@n).next() === None) {
                    @set.insert(@n)
                    @dfs.push_start_node(@n)
                }
            }`);
  emit(make,"complete_search",3);
  add(`            @dfs.complete_search()
            @set.union_not(@dfs.visited_set())`);
  emit(make,"",3);
  add(`            let @extra = @g.Node.new(@value.num_nodes())
            return { @value, @set, @extra }
        }
    }
}

export class implGraph<@g> implements graph.DirectedGraph<@wrapper<@g & graph.DirectedGraph>> {
    declare Node: graph.Node<@g>`);
  emit(base,"fn",1);
  add("    num_nodes(self: graph.Base<@g>): usize {");
  emit(base,"",2);
  add(`        return self.@extra + 1
    }
}`);
  emit(start,"");
  add(`
export class implStart<@g> implements graph.StartNode<@wrapper<@g & graph.StartNode>> {
    start_node(self: graph.Entry<@g>): Node<@g> { return self.@value.start_node() }
}

export class implSucc<@g> implements graph.Successors<@wrapper<@g & graph.StartNode & graph.Successors>> {
    successors(self: graph.Outgoing<@g>, @key: Node<@g>): Iterator<Node<@g>> {
        let @edges
        let @link
        if (@key === self.@extra) {`);
  emit(out,"None",3);
  add(`            @edges = None
            @link = Some(self.@value.start_node())
        } else {`);
  emit(out,"then_some",3);
  add(`            @edges = Some(self.@value.successors(@key))
            @link = self.@set.contains(@key) ? self.@extra : None
        }
        return into_flat_iter(@edges).chain(@link)
    }
}`);
  return lines.concat(...plan.notes(Infinity),"").join("\n");
}

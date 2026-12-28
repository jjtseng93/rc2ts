// Recover each edge operation from its actual trait bound and delegate.
// A wrapper implementing Successors can require only Predecessors on its
// field, or vice versa. Do not require both on every wrapped graph.
import {implementationItems} from "./associated-impl-syntax";
import {binding} from "./flow-bindings";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {decl} from "./receiver-types";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

export function graphEdges(owner:RecordScope){
  const index=binding(owner,"Idx","trait");
  need(index.owner.id==="rustc_index::idx","graph index type");
  signature(index.owner,"fn new(idx:usize)->Self;");
  requireShape(decl(binding(owner,"DirectedGraph","trait")).row,`pub trait DirectedGraph{
    type Node:Idx;
    fn num_nodes(&self)->usize;
    fn iter_nodes(&self,)->impl Iterator<Item=Self::Node>+DoubleEndedIterator+ExactSizeIterator {
      (0..self.num_nodes()).map(<Self::Node as Idx>::new)
    }
  }`,{});
  for(const [trait,name] of [["Successors","successors"],["Predecessors","predecessors"]])
    requireShape(decl(binding(owner,trait,"trait")).row,`pub trait ${trait}:DirectedGraph{
      fn ${name}(&self,node:Self::Node)->impl Iterator<Item=Self::Node>;
    }`,{});
  return index;
}

// The empty type argument describes a borrowed trait object, while the
// explicit argument types a dictionary specialized for the wrapper.
function graphApi(ctx:RecordIndex,a:Capture){
  return ctx.inputs(ctx.scope,`import type { Nodes as Iterator, usize } from "@rc2ts/collections";
export type { Iterator, usize };
interface Graph {
    readonly Node: usize;
    num_nodes(): usize;
}
interface Out extends Graph { successors(node: this["Node"]): Iterator<this["Node"]> }
interface In extends Graph { predecessors(node: this["Node"]): Iterator<this["Node"]> }
type NodeOf<T> = T extends { ${a.field}: infer G extends Graph } ? G["Node"] : never;
export type DirectedGraph<T = never> = [T] extends [never] ? Graph : { num_nodes(self: T): usize };
export type Successors<T = never> = [T] extends [never] ? Out : { successors(self: T, node: NodeOf<T>): Iterator<NodeOf<T>> };
export type Predecessors<T = never> = [T] extends [never] ? In : { predecessors(self: T, node: NodeOf<T>): Iterator<NodeOf<T>> };
`);
}

function delegated(row:Row,a:Capture){
  const b={...a},code=(text:string)=>substitute(text,b);
  if(shape(row,`impl<@g:DirectedGraph> DirectedGraph for @wrapper<@g>{
    type Node=@g::Node;
    fn num_nodes(&self)->usize{self.@field.num_nodes()}
  }`,b))return code(`    implGraph<@g extends DirectedGraph>(): DirectedGraph<@wrapper<@g>> {
        type Node = @g["Node"]
        return { num_nodes(self): usize { return self.@field.num_nodes() } }
    }`);
  if(!shape(row,`impl<@g:@bound> @trait for @wrapper<@g>{
    fn @method(&self,@node:Self::Node)->impl Iterator<Item=Self::Node>{self.@field.@delegate(@node)}
  }`,b))return;
  const edges=new Map([["Successors","successors"],["Predecessors","predecessors"]]);
  if(edges.get(b.bound)!==b.delegate||edges.get(b.trait)!==b.method)return;
  const name=b.trait==="Successors"?"implSucc":"implPred";
  return code(`    ${name}<@g extends @bound>(): @trait<@wrapper<@g>> {
        return {
            @method(self, @node: @g["Node"]): Iterator<@g["Node"]> {
                return self.@field.@delegate(@node)
            }
        }
    }`);
}

export function graphForwarding(tokens:Row,get:()=>RecordIndex){
  if(!["DirectedGraph","Successors","Predecessors","num_nodes","new"].every(k=>tokens.includes(k)))return;
  const plan=implementationItems(tokens,["struct","impl"]);
  if(!plan||plan.items.length!==5)return;
  const [record,make,...forward]=plan.items,a:Capture=Object.create(null);
  if(!shape(record.d.row,"#[derive(Clone,Copy,Debug)]pub struct @wrapper<@g>{pub @field:@g,}",a)||
    !shape(make.d.row,"impl<@g>@wrapper<@g>{pub fn new(@field:@g)->Self{Self{@field}}}",a))return;
  const ctx=get(),s=ctx.scope,owner=binding(s,"DirectedGraph","trait").owner;
  const names=new Set(["DirectedGraph","Predecessors","Successors"]);
  for(const u of plan.groups.flat()){
    const origin=s.find([u.local]);
    if(!origin||u.glob||!names.delete(u.local)||origin.owner!==owner||origin.name!==u.local||
      !sameBinding(s.find(u.path),origin))return;
  }
  if(names.size||!s.primitive("usize")||!s.prelude("Iterator"))return;
  graphEdges(owner);
  const lines=forward.map(t=>delegated(t.d.row,a));
  if(lines.some(t=>!t)||new Set(lines.map(t=>t?.split("<")[0])).size!==lines.length)return;
  const api=graphApi(ctx,a),code=(text:string)=>substitute(text,a);
  const out=['import { DirectedGraph, Predecessors, Successors, Iterator, usize } from '+JSON.stringify(api),"",
    ...plan.notes(record.at+record.d.row.length-1),code("export type @wrapper<@g> = { @field: @g }"),"",
    ...plan.notes(make.at+make.d.row.length-1),code(`export const @wrapper = {
    new<@g>(@field: @g) { return { @field } },`)];
  for(const [i,t] of forward.entries())
    out.push("",...plan.notes(t.at+t.d.row.length-1).map(c=>"    "+c),lines[i]+(i===forward.length-1?"":","));
  return out.concat("}",...plan.notes(Infinity),"").join("\n");
}

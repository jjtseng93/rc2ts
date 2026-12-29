import {print,type Captures} from "./choice-head";
import {binding} from "./flow-bindings";
import {graphEdges} from "./graph-forwarding";
import {decl} from "./receiver-types";
import type {RecordIndex} from "./record-index";
import {requireShape} from "./record-repetitions";
import {need} from "./traversal-model";
import type {Directives} from "./use";

// Keep the inherent slice view separate from the Successors iterator.
// Idx keys carry the JS constructor for the otherwise erased SCC index.
// Stack entries and mutable index slots have disjoint ownership.
export function annotationInputs(ctx:RecordIndex,d:Directives,a:Captures){
  const s=ctx.scope;
  const deps:Record<string,string>={
    debug_assert_matches:"core::macros",Debug:"core::fmt",PhantomData:"core::marker",Range:"core::ops::range",
    Idx:"rustc_index::idx",IndexSlice:"rustc_index::slice",IndexVec:"rustc_index::vec",
    debug:"tracing::macros",instrument:"tracing",trace:"tracing::macros",FxHashSet:"rustc_hash",
    VecGraph:"rustc_data_structures::graph::vec_graph",DirectedGraph:"rustc_data_structures::graph",
    Successors:"rustc_data_structures::graph",NumEdges:"rustc_data_structures::graph"
  };
  need(!d.modules.length&&d.uses.length===Object.keys(deps).length,"unexpected graph dependency");
  for(const {local,path,vis,glob} of d.uses){
    need(!glob&&!vis&&path.at(-1)===local,"unexpected graph import "+local);
    if(local==="instrument")need(s.macro(path)?.owner.id==="tracing_attributes","graph instrumentation");
    if(local==="instrument")continue;
    const ref=s.find(path);
    need(ref&&ref.name===local&&ref.owner.id===deps[local],"invalid graph binding "+local);
  }
  for(const name of ["debug_assert_matches","debug","trace","instrument"])
    need(s.macro([name])?.name===name&&s.macro([name])?.owner.id===(name==="instrument"?"tracing_attributes":deps[name]),"invalid graph macro "+name);
  graphEdges(binding(s,"DirectedGraph","trait").owner);
  requireShape(decl(binding(s,"NumEdges","trait")).row,"pub trait NumEdges:DirectedGraph{fn num_edges(&self)->usize;}",{});
  const vector=binding(s,"VecGraph","struct").owner;
  const ts=ctx.load(vector);
  need(ts?.includes("export class VecGraph<")&&ts.includes("static new<"),"missing concrete graph constructor");
  ctx.provide(s,"inputs",String.raw`import {type Idx,usize,type Key,Usize,List,Iterator as Cursor,debug_assert} from "@rc2ts/collections"
export {type Idx,usize,type Key,Usize,Cursor,debug_assert}
export function debug_assert_matches(a:string,b:string){debug_assert(a===b)}
export function debug_assert_eq(a:number,b:number|null){debug_assert(a===b)}
export {Some,None} from "@rc2ts/compat"
export {trace,trace as debug} from "@rc2ts/flow"
export {PhantomData,instrument} from "@rc2ts/host"
export interface Debug{toString():string}
export function assert(test:boolean,msg="assertion failed"){if(!test)throw Error(msg)}
export function panic(pattern:string,...args:number[]):never{let i=0;throw Error(pattern.replace(/\{\w+:\?\}/g,()=>String(args[i++])))}
export function unreachable(pattern:string,value:{tag:string}):never{throw Error(pattern.replace("{other:?}",JSON.stringify(value)))}
export {iter_nodes,expect as unwrap} from "@rc2ts/collections"
`+print(a,`export class Row<T> {constructor(data:Omit<T,"len"|"successors"|"@create_scc"|"@start_walk_from"|"@inspect_node"|"find_state"|"@walk_unvisited_node">){Object.assign(this,data)}}
export interface DirectedGraph<N extends Idx>{num_nodes():usize}
export interface NumEdges {num_edges():usize}
export interface Successors<N extends Idx=Idx> extends DirectedGraph<N>{
    readonly Node:N
    iter_nodes?():Iterable<N>
    successors(n:N):Cursor<N>
}
export function edges<S extends Idx>(pairs:[S,S][]){return new List(pairs)}
export type Range<K>={start:K,end:K}
export function Range<K>(start:K,end:K):Range<K>{return {start,end}}
export class Vec<T>{
    constructor(private data:T[]=[]){}
    static with_capacity<T>(n:usize){usize(n);return new Vec<T>()}
    static new<T>(){return new Vec<T>()}
    len(){return this.data.length}
    at(i:number){if(usize(i)>=this.data.length)throw RangeError("index");return this.data.at(Number(i))!}
    last_mut(){return this.at(this.len()-1)}
    pop(){if(!this.len())throw Error("empty");return this.data.pop()!}
    push(value:T){this.data.push(value)}
    extend(v:T[]){for(let x of v)this.data.push(x)}
    slice(r:Range<number>){return this.data.slice(r.start,r.end)}
    drain(start:number){return new Drain(this.data.splice(start))}
}
export interface IndexSlice<K,T>{len():usize;at(i:K):T}
export class IndexVec<K extends Idx,T>{
    constructor(readonly key:Key<K>,private data:T[]=[]){}
    static new<K extends Idx,T>(key:Key<K>){return new IndexVec<K,T>(key)}
    len(){return this.data.length}
    at(i:K){if(usize(i)>=this.data.length)throw RangeError("index");return this.data.at(Number(i))!}
    push(v:T){const k=this.key.new(this.len());this.data.push(v);return k}
    indices(){return Array.from({length:this.len()},(_,i)=>this.key.new(i))}
}
export class Nodes<N extends Idx,S>{ constructor(private v:S[]){} len(){return this.v.length} at(i:N){if(usize(i)>=this.v.length)throw RangeError("index");return this.v.at(i)!} }
export class FxHashSet<T>{
    static default<T>(){return new FxHashSet<T>()}
    private data=new Set<T>()
    clear(){this.data.clear()}
    insert(v:T){if(this.data.has(v))return false;this.data.add(v);return true}
}
export type Option<T>=T|null
class State {
    constructor(readonly tag:string, readonly depth?:number,readonly annotation?:unknown,readonly parent?:number,readonly scc_index?:number){}
}
class Walk {
    constructor(readonly tag:string, readonly annotation:unknown, readonly min_depth?:number, readonly scc_index?:number){}
}
export const @NodeState={
   @NotVisited:new State("@NotVisited") as {tag:"@NotVisited"},
   @BeingVisited<A>(x:{depth:number,annotation:A}){return new State("@BeingVisited",x.depth,x.annotation) as {tag:"@BeingVisited"}&typeof x},
   @InCycle<S extends Idx,A>(x:{scc_index:S,annotation:A}){return new State("@InCycle",undefined,x.annotation,undefined,x.scc_index) as {tag:"@InCycle"}&typeof x},
   InCycleWith<N extends Idx>(x:{parent:N}){return new State("InCycleWith",undefined,undefined,x.parent) as {tag:"InCycleWith"}&typeof x}
}
export const @WalkReturn={
   @Cycle<A>(x:{min_depth:number,annotation:A}){return new Walk("@Cycle",x.annotation,x.min_depth) as {tag:"@Cycle"}&typeof x},
   @Complete<S extends Idx,A>(x:{scc_index:S,annotation:A}){return new Walk("@Complete",x.annotation,undefined,x.scc_index) as {tag:"@Complete"}&typeof x}
}
export class Stack<T>{
    constructor(private data:T[]){}
    len(){return this.data.length}
    last_mut(){return this.data.at(-1)!}
    pop(){let t=this.last_mut();this.data.pop();return t}
    push(v:T){this.data.push(v)}
}
class Slot<T>{constructor(public value:T){}}
export class Slots<K extends number,T>{
    private a=new Map<number,Slot<T>>()
    static from_elem_n<K extends number,T>(v:T,n:number){const a=new Slots<K,T>();for(let i=0;i<usize(n);i++)a.a.set(i,new Slot(v));return a}
    private slot(i:K){const slot=this.a.get(usize(i));if(!(slot instanceof Slot))throw RangeError("index");return slot}
    at(i:K){return this.slot(i).value}
    set(i:K,v:T){this.slot(i).value=v}
}
class Drain<T>{
    constructor(private a:T[]){}
    filter(test:(v:T)=>boolean){const values:T[]=[];for(const v of this.a)if(test(v))values.push(v);return values}
}
`));
  return ctx.relative(vector);
}

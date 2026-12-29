// Resolve the graph, traversal and storage providers in their declaring
// scopes. The view couples Rust's separate trait dictionaries to a single
// object that can be consumed by the translated dominator algorithm.
import {binding} from "./flow-bindings";
import {graphEdges} from "./graph-forwarding";
import {sameBinding} from "./input-shapes";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape} from "./record-repetitions";
import {need} from "./traversal-model";
import type {Use} from "./use";

function trivialTraversal(s:RecordScope,macro:string,cache:string){
  const rule=s.macro([macro]);
  need(rule?.name===macro&&rule.owner.local,"missing traversal rule");
  requireShape(s.expand([macro],[cache])??[],`
    impl<'@t> crate::ty::TypeFoldable<crate::ty::TyCtxt<'@t>> for @cache{
      fn try_fold_with<@f:crate::ty::FallibleTypeFolder<crate::ty::TyCtxt<'@t>>>(
        self,_:&mut @f,)->::std::result::Result<Self,@f::Error>{Ok(self)}
      #[inline]fn fold_with<@f:crate::ty::TypeFolder<crate::ty::TyCtxt<'@t>>>(self,_:&mut @f,)->Self{self}
    }
    impl<'@t> crate::ty::TypeVisitable<crate::ty::TyCtxt<'@t>> for @cache{
      #[inline]fn visit_with<@f:crate::ty::TypeVisitor<crate::ty::TyCtxt<'@t>>>(&self,_:&mut @f)->@f::Result{
        <@f::Result as ::rustc_middle::ty::VisitorResult>::output()
      }
    }`,{cache});
}

function dependencies(ctx:RecordIndex,uses:Use[]){
  const s=ctx.scope;
  const names=new Set(("Arc OnceLock graph Dominators dominators StableHash StableHashCtxt StableHasher IndexSlice IndexVec "+
    "TyEncodable TyDecodable TypeFoldable TypeVisitable Decodable Decoder Encodable Encoder SmallVec "+
    "Postorder BasicBlock BasicBlockData START_BLOCK").split(" "));
  let derive=false;
  for(const u of uses){
    if(u.path.join("::")==="rustc_macros::StableHash"&&u.local==="StableHash"&&!derive){
      need(s.find(u.path)?.kind==="macro","stable hash derive");
      derive=true;
      continue;
    }
    const b=s.find([u.local]),from=s.find(u.path);
    need(b&&from&&names.delete(u.local)&&sameBinding(from,b)&&from.external===b.external&&!u.glob,
      "unresolved graph import "+u.local);
  }
  need(!names.size&&derive&&s.primitive("usize")&&s.prelude("Iterator")&&s.prelude("Vec")&&s.prelude("None"),"graph environment");
  for(const [key,origin] of [["Arc","alloc::rcs::arc::Arc"],["OnceLock","std::sync::once_lock::OnceLock"],
    ["std::ops::Deref","core::ops::deref::Deref"]]){
    const b=s.find(key.split("::"));
    need(b?.external===origin,"invalid shared storage "+key);
  }
  const small=s.find(["SmallVec"]);
  need(small?.external==="smallvec::SmallVec"||small?.name==="SmallVec"&&small.owner.id==="smallvec","small vector");
  for(const name of ["TyEncodable","TyDecodable","TypeFoldable","TypeVisitable"])
    need(binding(s,name,"macro").owner.id==="rustc_macros","unsupported derive "+name);
  for(const name of ["Decodable","Decoder","Encodable","Encoder"])
    need(binding(s,name,"trait").owner.id==="rustc_serialize::serialize","serialization trait "+name);
  for(const name of ["StableHash","StableHashCtxt"])
    need(binding(s,name,"trait").owner.id==="rustc_data_structures::stable_hash","hash trait "+name);
  const hash=s.find(["rustc_data_structures","stable_hash","StableHasher"]);
  need(hash&&sameBinding(s.find(["StableHasher"]),hash),"stable hasher");
  const graph=s.find(["graph","StartNode"])?.owner;
  need(graph?.id==="rustc_data_structures::graph","graph trait scope");
  graphEdges(graph);
  const dom=binding(s,"Dominators","struct").owner,walk=binding(s,"Postorder","struct").owner;
  need(graph.child("dominators")===dom&&binding(s,"dominators","fn").owner===dom&&
    binding(s,"IndexVec","struct").owner.id==="rustc_index::vec"&&binding(s,"IndexSlice","struct").owner.id==="rustc_index::slice",
    "graph storage");
  const mir=binding(s,"BasicBlock","struct");
  need(mir.indexType&&mir.owner.child("traversal")===walk&&binding(s,"BasicBlockData","struct").owner===mir.owner&&
    binding(s,"START_BLOCK","const").owner===mir.owner,"traversal block type");
  const traversal=ctx.load(walk),algorithm=ctx.load(dom);
  need(traversal?.includes("export class Postorder<")&&algorithm?.includes("export function dominators<")&&
    algorithm.includes("export class Dominators<"),"translated postorder and dominators required");
  return {walk:ctx.link(walk),dom:ctx.link(dom,"@/"+dom.id.replaceAll("::","/"))};
}

export function graphInputs(ctx:RecordIndex,uses:Use[],blocks:string,cache:string,macro:string){
  const s=ctx.scope,{walk,dom}=dependencies(ctx,uses);
  trivialTraversal(s,macro,cache);
  const host=ctx.relative(s);
  ctx.provide(s,"graph",`import type {impl,${blocks}} from "${host}";
import type * as index from "@rc2ts/collections";
import type {BasicBlock,Instance} from "${walk}/@imports";
import {Ok} from "@rc2ts/host";
export {START_BLOCK,type BasicBlock} from "${walk}/@imports";
export {Iterator,None,usize,debug_assert,type MirSlice as IndexSlice,MirRows as IndexVec,InlineRows as SmallVec,CollectVec as Vec} from "@rc2ts/collections";

export interface BasicBlockData<T>{
    terminator:{successors():index.Iterator<BasicBlock>};
    mono_successors(tcx:T,instance:Instance<T>):index.Iterator<BasicBlock>;
    statements:object[];
    is_cleanup:boolean;
}
export interface Deref<G>{deref(self:G):index.MirSlice<BasicBlock,BasicBlockData<unknown>>}
export interface DirectedGraph<G>{num_nodes(self:G):number}
export interface StartNode<G>{start_node(self:G):BasicBlock}
export interface Successors<G>{successors(self:G,node:BasicBlock):index.Iterator<BasicBlock>}
export interface Predecessors<G>{predecessors(self:G,node:BasicBlock):index.Iterator<BasicBlock>}
class View<T>{
    declare Node:BasicBlock;
    constructor(readonly graph:${blocks}<T>,private readonly methods:typeof impl){}
    num_nodes(){return this.methods.implDirectedGraph<T>().num_nodes(this.graph);}
    start_node(){return this.methods.implStartNode<T>().start_node(this.graph);}
    successors(node:BasicBlock){return this.methods.implSuccessors<T>().successors(this.graph,node);}
    predecessors(node:BasicBlock){return this.methods.implPredecessors<T>().predecessors(this.graph,node);}
}
export function view<T>(g:${blocks}<T>,methods:typeof impl){return new View(g,methods);}
export type _=unknown;
export type Encoder=object;
export type Decoder=object;
export type StableHashCtxt=object;
export type StableHasher=object;
export function ${macro}<T extends object>(type:new()=>T){
    return {
        type,
        try_fold_with(self:T,_:object){return Ok(self);},
        fold_with(self:T,_:object){return self;},
        visit_with<R>(self:T,visitor:{Result:{output():R}}){return visitor.Result.output();}
    };
}
`);
  return {walk,dom,graph:ctx.relative(s,"graph")};
}

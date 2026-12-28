// Builders which intern scalar keys and take an immutable snapshot of a
// dense relation. Verify identity-only freeze/deref before using Readonly;
// the closure computation and every query remain on the caller side.
import {basename} from "node:path";
import {implementationItems} from "./associated-impl-syntax";
import {prune,queries,render} from "./edge-queries";
import {distinct} from "./expansion-bridge";
import {binding} from "./flow-bindings";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {testProviderTokens,type RecordBinding,type RecordIndex,type RecordScope} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {emitted} from "./word-codec";
import {denseMatrix} from "./word-matrix";

function standard(s:RecordScope){
  need(s.primitive("usize")&&s.primitive("bool")&&["Eq","Clone","Default","Copy","Option","Some","None","FnMut","FnOnce","Vec","Iterator","vec"]
    .every(k=>s.prelude(k)&&!s.macro([k])),"edge prelude");
  for(const [name,id] of Object.entries({Deref:"core::ops::deref::Deref",Hash:"core::hash::Hash",Debug:"core::fmt::Debug",
    mem:"core::mem","mem::swap":"core::mem::swap"}))need(s.find(name.split("::"))?.external===id,"edge source "+name);
  const frozen=binding(s,"Frozen","struct");
  requireShape(frozen.owner.source().tokens,`#[derive(Debug,Clone)] pub struct Frozen<@T>(@T);
    impl<@T> Frozen<@T>{pub fn freeze(@v:@T)->Self{Frozen(@v)}}
    impl<@T> std::ops::Deref for Frozen<@T>{type Target=@T;fn deref(&self)->&@T{&self.0}}`,{});
  need(frozen.owner.find(["std","ops","Deref"])?.external==="core::ops::deref::Deref","frozen deref");
  edgeSets(s);
}
export function edgeSets(s:RecordScope){
  const set=binding(s,"FxIndexSet","type"),fx=set.owner;
  need(shape(fx.source().items.get(set.name)?.row??[],"pub type FxIndexSet<@V>=indexmap::IndexSet<@V,FxBuildHasher>;"),"ordered key set");
  function external(owner:RecordScope,path:Row,id:string){
    const b=owner.find(path);
    need(b&&(b.external===id||!b.owner.local&&b.owner.id+"::"+b.name===id),"edge storage "+id);
  }
  external(s,["FxHashSet"],"rustc_hash::FxHashSet");
  external(fx,["FxBuildHasher"],"rustc_hash::FxBuildHasher");
  const setType=fx.find(["indexmap","IndexSet"]);
  need(setType&&(setType.external==="indexmap::IndexSet"||!setType.owner.local&&setType.name==="IndexSet"&&
    /^indexmap(?:::set)?$/.test(setType.owner.id)),"indexmap storage");
}
const aliases=["bool","usize","Option","Some","None","Vec","mem","match","map_or","@Index","extend","cloneBuilder","retain","Build",
  "Deref","FnOnce","BitMatrix","Frozen","FxHashSet","FxIndexSet"];
function api(a:Capture,path:string){
  const host=["Some","None","Vec","mem","match","map_or","extend","retain","FnOnce","Frozen","FxHashSet","FxIndexSet"];
  return ['import * as EdgeStorage from "@rc2ts/collections/edge";','import {BitMatrix} from '+JSON.stringify(path),
    "export {BitMatrix}","export type usize=number","export type bool=boolean","export type Option<T>=T|null",
    ...host.map(k=>"export import "+k+" = EdgeStorage."+k+";"),
    render(`export const @Index=(n:number)=>n
interface @Edge {source:number;target:number}
export function cloneBuilder<T>(s:{@elements:FxIndexSet<T>,@edges:FxHashSet<@Edge>}){
    return {@elements:s.@elements.clone(),@edges:s.@edges.clone(e=>({source:e.source,target:e.target}))}
}
export interface Build<T>{
    @build_is_empty():boolean
    @build_elements():T[]
    @build_index(a:T):number|null
    @build_add_index(a:T):number
    @build_maybe_map<U>(f:(a:T)=>U|null):Build<U>|null
    @build_add(a:T,b:T):void
    @build_freeze():Deref<T>
}
interface Methods<T>{
    clone():Deref<T>
    @view_maybe_map<U>(f:(a:T)=>U|null):Deref<U>|null
    @view_contains(a:T,b:T):boolean
    @view_reachable_from(a:T):T[]
    @view_postdom_upper_bound(a:T,b:T):T|null
    @view_mutual_immediate_postdominator(m:T[]):T|null
    @view_minimal_upper_bounds(a:T,b:T):T[]
    @view_parents(a:T):T[]
    @view_minimal_scc_representative(a:T):T
    readonly @view_with_closure:FnOnce<BitMatrix<number,number>>
    @view_base_edges():[T,T][]
}
export interface Deref<T> extends Omit<Methods<T>,"@view_with_closure">{
    @build_is_empty():boolean
    @build_elements():IterableIterator<T>
}
export function Deref<T>(a:Build<T>,b:Methods<T>):Deref<T>{
    return Object.assign(b,{@build_is_empty:a.@build_is_empty,@build_elements(){return a.@build_elements().values()}})
}
`,a)].join("\n");
}

function model(tokens:Row,s:RecordScope,local:string){
  const plan=implementationItems(tokens,["impl","struct","fn"]);
  need(plan&&plan.items.map(x=>x.kind).join()==="struct,struct,impl,impl,impl,struct,struct,impl,impl,fn","edge blocks");
  const uses=plan.groups.flat(),expected=new Set(["Hash","Debug","mem","Deref","BitMatrix","Frozen","FxHashSet","FxIndexSet"]);
  for(const u of uses){
    const origin=s.find(u.path);
    need(!u.glob&&u.path.at(-1)===u.local&&expected.delete(u.local)&&origin&&sameBinding(s.find([u.local]),origin),"edge import "+u.local);
  }
  need(!expected.size,"missing edge import");
  standard(s);
  const a:Capture={},code:Row=[];
  const item=(n:number,pattern:string,ts:string)=>{
    const {at,d}=plan.items[n];
    requireShape(d.row,pattern,a);
    code.push(...plan.notes(at+d.row.length),render(ts,a));
  };
  item(0,`#[derive(Clone,Debug)] pub struct @TransitiveRelationBuilder<T>{
    @elements:FxIndexSet<T>,@edges:FxHashSet<@Edge>,
  }`,`export type @TransitiveRelationBuilder<T>={
    @elements:FxIndexSet<T>;
    @edges:FxHashSet<@Edge>;
}`);
  item(1,`#[derive(Debug)] pub struct @TransitiveRelation<T>{
    @builder:Frozen<@TransitiveRelationBuilder<T>>,@matrixField:Frozen<BitMatrix<usize,usize>>,
  }`,`export type @TransitiveRelation<T>={
    @builder:Frozen<@TransitiveRelationBuilder<T>>;
    @matrixField:Frozen<BitMatrix<usize,usize>>;
}`);
  item(2,`impl<T> Deref for @TransitiveRelation<T>{
    type Target=Frozen<@TransitiveRelationBuilder<T>>;fn deref(&self)->&Self::Target{&self.@builder}
  }`,`function deref<T>(self:@TransitiveRelation<T>):Frozen<@TransitiveRelationBuilder<T>>{
    return self.@builder
}`);
  item(3,`impl<T:Clone> Clone for @TransitiveRelation<T>{
    fn clone(&self)->Self{@TransitiveRelation{
      @builder:Frozen::freeze(self.@builder.deref().clone()),@matrixField:Frozen::freeze(self.@matrixField.deref().clone()),
    }}
  }`,`function clone<T>(self:@TransitiveRelation<T>):Deref<T>{
    return @TransitiveRelation({
        @builder:Frozen.freeze(cloneBuilder(self.@builder)),
        @matrixField:Frozen.freeze(self.@matrixField.clone()),
    })
}`);
  item(4,`impl<T:Eq+Hash> Default for @TransitiveRelationBuilder<T>{
    fn default()->Self{@TransitiveRelationBuilder{@elements:Default::default(),@edges:Default::default()}}
  }`,`export const @TransitiveRelationBuilder={
    default<T>(){
        return impl<T>({@elements:FxIndexSet.default(),@edges:FxHashSet.default()})
    }
}`);
  item(5,"#[derive(Copy,Clone,PartialEq,Eq,PartialOrd,Debug,Hash)] struct @Index(usize);","type @Index=usize");
  item(6,"#[derive(Clone,PartialEq,Eq,Debug,Hash)] struct @Edge{source:@Index,target:@Index,}",
    "interface @Edge{source:@Index;target:@Index;}");
  distinct([a.elements,a.edges]);distinct([a.builder,a.matrixField]);
  for(const n of [7,8]){
    const {at,d}=plan.items[n];
    code.push(queries(n===7,d.row,a,at,plan.notes));
  }
  const keys=aliases.map(k=>render(k,a));
  distinct([...keys,a.TransitiveRelationBuilder,a.TransitiveRelation,a.pare_down,a.Edge,"self","clone","deref","relation","impl","base"]);
  code.push(...plan.notes(Infinity),prune(plan.items[9].d.row,a));
  code.unshift("import {"+keys.join(",")+"} from "+JSON.stringify(local)+";");
  return {a,ts:code.join("\n")+"\n"};
}

export function relationProvider(ctx:RecordIndex,b:RecordBinding){
  const path=ctx.relative(b.owner,"api");
  const p=model(testProviderTokens(b.owner),b.owner,"./"+basename(path));
  need(p.a.TransitiveRelationBuilder===b.name,"relation constructor");
  emitted(ctx,b,p.ts);
  return {a:p.a,path:ctx.relative(b.owner),api:path};
}
export function edgeTables(tokens:Row,get:()=>RecordIndex){
  if(!["Frozen","BitMatrix","FxHashSet","FxIndexSet","union_rows","intersect_rows","impl"].every(t=>tokens.includes(t)))return;
  const ctx=get(),s=ctx.scope,p=model(tokens,s,ctx.relative(s,"api"));
  const matrix=denseMatrix(ctx,binding(s,"BitMatrix","struct"));
  ctx.provide(s,"api",api(p.a,matrix));
  return p.ts;
}

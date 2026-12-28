import {basename} from "node:path";
import {implementationItems} from "./associated-impl-syntax";
import {definition,distinct} from "./expansion-bridge";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import type {RecordScope} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {checkHashMap} from "./solver-cache";
import {need} from "./traversal-model";
import type {ResolveUse,Use} from "./use";
import {substitute} from "./visitor-walker";

function bindings(s:RecordScope,uses:Use[]){
  need(uses.map(u=>u.local).join()==="Hash,FxHashMap,Lock,DepNodeIndex,TyCtxt","tracked map imports");
  for(const u of uses){
    const local=s.find([u.local]);
    need(local&&!u.glob&&u.local===u.path.at(-1)&&sameBinding(s.find(u.path),local),"tracked import "+u.local);
  }
  need(["Eq","Clone","Default","Option","Some","Debug","PartialEq"].every(t=>s.prelude(t)),"tracked prelude");
  need(s.find(["Hash"])?.external==="core::hash::Hash","tracked key");
  checkHashMap(s,"FxHashMap");
  const lock=definition(s,"Lock","struct","rustc_data_structures::sync::lock");
  signature(lock,"impl<T:Default> Default for Lock<T>{#[inline] fn default()->Self{Lock::new(T::default())}}");
  signature(lock,"pub fn new(inner:T)->Self{");
  signature(lock,"pub fn borrow(&self)->LockGuard<'_,T>{self.lock()}");
  signature(lock,"pub fn borrow_mut(&self)->LockGuard<'_,T>{self.lock()}");
  signature(lock,'fn lock_held()->!{panic!("lock was already held")}');
  const graph=definition(s,"DepNodeIndex","struct","rustc_middle::dep_graph::graph");
  definition(graph,"rustc_index::newtype_index","macro","rustc_index_macros");
  signature(graph,"rustc_index::newtype_index!{pub struct DepNodeIndex{}}");
  need(s.find(["DepNodeIndex"])?.indexType,"copyable dependency index");
  signature(graph,"pub fn read_index(&self,dep_node_index:DepNodeIndex){");
  const tcx=definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  definition(tcx,"DepGraph","struct",graph.id);
  signature(tcx,"pub struct TyCtxt<'tcx>{gcx:&'tcx GlobalCtxt<'tcx>,}");
  signature(tcx,`impl<'tcx>Deref for TyCtxt<'tcx>{type Target=&'tcx GlobalCtxt<'tcx>;
    #[inline(always)]fn deref(&self)->&Self::Target{&self.gcx}}`);
  signature(tcx,"pub dep_graph:DepGraph,");
}

// Default supplies the clone operation for its map's derived records.
// A Copy field may be shared, a generic payload must implement Clone.
// Methods use the new receiver and never capture the old record.
function inputs(a:Capture){
  const fields=[{name:a.dep,copy:true},{name:a.cached,copy:false}];
  const copy=fields.map(({name,copy})=>name+": "+(copy?"item."+name:"cloneField(item."+name+")"));
  return `export { LocalMap as Lock, RecordMap as FxHashMap, type ScalarHash as Hash, type OwnedClone as Clone } from "@rc2ts/sync";
export type { Option } from "@rc2ts/compat";
export type DepNodeIndex = number;
export interface TyCtxt<$tcx = unknown> { dep_graph: { read_index(node: DepNodeIndex): void } }

import { LocalMap, RecordMap, cloneField } from "@rc2ts/sync";
import type { ${a.record} } from ${JSON.stringify("./"+a.module)};
export class Default {
    static default<Key, Value>() {
        return LocalMap.new(new RecordMap<Key, ${a.record}<Value>>(item => ({
            ${copy.join(",\n            ")},
            ${a.read}: item.${a.read}
        })));
    }
}
`;
}

export function trackedMap(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["DepNodeIndex","TyCtxt","FxHashMap","Lock","read_index","borrow_mut"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["struct","impl"]);
  need(plan?.items.map(e=>e.kind).join()==="struct,impl,impl,impl,struct,impl","tracked map items");
  const ctx=resolve.recordIndex(),s=ctx.scope,{items,notes}=plan;
  bindings(s,plan.groups.flat());
  const [cache,clone,init,lookup,node,access]=items,a:Capture={module:basename(s.file,".rs")};
  const imports=["Hash","FxHashMap","Lock","DepNodeIndex","TyCtxt","Clone","Default","Option"];
  const lines=[...notes(cache.at+1),"import { "+imports.join(", ")+" } from "+JSON.stringify("./"+a.module+".inputs")+";",""];
  function emit(item:typeof cache,pattern:string,output:string){
    requireShape(item.d.row,pattern,a);
    lines.push(...notes(item.at+item.d.row.length),substitute(output,a));
  }
  emit(cache,"pub struct @cache<@K,@V>{@map:Lock<FxHashMap<@K,@record<@V>>>,}",
    `export interface @cache<@K, @V> {
    @map: Lock<FxHashMap<@K, @record<@V>>>
}`);
  emit(clone,`impl<@K:Clone,@V:Clone>Clone for @cache<@K,@V>{
    fn clone(&self)->Self{Self{@map:Lock::new(self.@map.borrow().clone())}}}`,
    `export const @cache = {
    clone<@K, @V>(self: @cache<@K, @V>) {
        return { @map: Lock.new(self.@map.borrow().clone()) }
    },`);
  emit(init,`impl<@K,@V>Default for @cache<@K,@V>{
    fn default()->Self{Self{@map:Default::default()}}}`,
    `    default<@K, @V>(): @cache<@K, @V> {
        return { @map: Default.default() }
    }
}`);
  emit(lookup,`impl<@K:Eq+Hash,@V:Clone>@cache<@K,@V>{
    pub fn @get<'@lt>(&self,@key:&@K,@cx:TyCtxt<'@lt>)->Option<@V>{
      Some(self.@map.borrow().get(@key)?.@read(@cx))}
    pub fn @insert(&self,@key:@K,@index:DepNodeIndex,@value:@V){
      self.@map.borrow_mut().insert(@key,@record::new(@index,@value));}}`,
    `export function impl<@K extends Hash, @V extends Clone>(self: @cache<@K, @V>) {
    return {
        @get<$@lt>(@key: @K, @cx: TyCtxt<$@lt>): Option<@V> {
            return self.@map.borrow().get(@key, v => v.@read(@cx))
        },
        @insert(@key: @K, @index: DepNodeIndex, @value: @V) {
            self.@map.borrow_mut().insert(@key, @record.new(@index, @value))
        }
    }
}`);
  emit(node,`#[derive(Debug,Clone,Eq,PartialEq)] pub struct @record<@T>{
    @dep:DepNodeIndex,@cached:@T,}`,
    `export type @record<@T> = {
    @dep: DepNodeIndex;
    @cached: @T;
    @read(@cx: TyCtxt): @T;
}`);
  emit(access,`impl<@T:Clone>@record<@T>{
    pub(crate)fn new(@dep:DepNodeIndex,@cached:@T)->Self{@record{@dep,@cached}}
    pub(crate)fn @read<'@life>(&self,@tcx:TyCtxt<'@life>)->@T{
      @tcx.dep_graph.read_index(self.@dep);self.@cached.clone()}}`,
    `export const @record = {
    new<@T extends Clone>(@dep: DepNodeIndex, @cached: @T) {
        return {
            @dep, @cached,
            @read<$@life>(@tcx: TyCtxt<$@life>): @T {
                @tcx.dep_graph.read_index(this.@dep);
                return this.@cached.clone()
            }
        }
    }
}`);
  distinct([...imports,a.K,a.V,a.cache,a.record,"impl","LocalMap","RecordMap","cloneField"]);
  distinct([...imports,a.T,a.record]);
  distinct([a.get,a.insert]);
  distinct([a.cx,a.key,"self","v"]);
  distinct([a.key,a.index,a.value,a.record,"self"]);
  distinct([a.dep,a.cached,a.read]);
  ctx.provide(s,"inputs",inputs(a));
  return [...lines,...notes(Infinity),""].join("\n");
}

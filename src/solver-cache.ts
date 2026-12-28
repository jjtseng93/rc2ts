// Tracked results have two storage layouts: a single successful result
// and one result per exact depth at which evaluation overflowed.
import {basename} from "node:path";
import {implementationItems} from "./associated-impl-syntax";
import {definition,distinct} from "./expansion-bridge";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {members} from "./receiver-types";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {rustTokens} from "./rust";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import type {ResolveUse,Use} from "./use";
import {substitute} from "./visitor-walker";

const quote=(s:string)=>JSON.stringify(s);

// Only borrowed associated types and calls are needed. In particular,
// reading the tracked result must still register a dependency in Cx.
export function solverTypes(ctx:RecordIndex,owner:RecordScope){
  const depth=definition(owner,"StackDepth","struct",owner.id+"::stack");
  definition(depth,"rustc_index::newtype_index","macro","rustc_index_macros");
  signature(depth,"rustc_index::newtype_index!{#[orderable]#[gate_rustc_only]pub(super) struct StackDepth{}}");
  need(owner.find(["BTreeMap"])?.external==="alloc::collections::btree::map::BTreeMap","ordered heads");
  need(owner.macro(["bitflags","bitflags"])?.owner.registry==="bitflags-2.13.2","path flags");
  signature(owner,"bitflags::bitflags!{#[derive(Debug,Clone,Copy,PartialEq,Eq)] pub struct PathsToNested:u8{");
  signature(owner,"type Input:Debug+Eq+Hash+Copy;");
  signature(owner,"type Result:Debug+Eq+Hash+Copy;");
  signature(owner,"type Tracked<T:Debug+Clone>:Debug;");
  signature(owner,"fn mk_tracked<T:Debug+Clone>(self,data:T,dep_node_index:Self::DepNodeIndex,)->Self::Tracked<T>;");
  signature(owner,"fn get_tracked<T:Debug+Clone>(self,tracked:&Self::Tracked<T>)->T;");
  signature(owner,"fn assert_evaluation_is_concurrent(&self);");
  return ctx.provide(owner,"solver",`export { BTreeMap, type u32 } from "@rc2ts/compat";
export { usize } from "@rc2ts/collections";
export { HashMap } from "@rc2ts/linked";
export type StackDepth = number;
export type PathsToNested = number;
export interface Cx {
    readonly Input: number|string|bigint|boolean;
    readonly Result: number|string|bigint|boolean;
    readonly DepNodeIndex: unknown;
    readonly Tracked: unknown;
    mk_tracked(result:this["Result"], dep_node:this["DepNodeIndex"]):this["Tracked"];
    get_tracked(tracked:this["Tracked"]):this["Result"];
    assert_evaluation_is_concurrent():void;
}
`);
}

export function checkHashMap(owner:RecordScope,name:string){
  const binding=owner.find([name]),fx=binding?.owner;
  need(binding?.name==="FxHashMap"&&fx?.registry==="rustc-hash-2.1.4"&&
    fx.find(["HashMap"])?.owner.id==="std::collections::hash::map","hash table alias");
  const alias=rustTokens("pub type FxHashMap<K,V>=HashMap<K,V,FxBuildHasher>;"),body=fx.packageTokens?.();
  need(body?.some((t,i)=>t===alias[0]&&alias.every((v,j)=>body[i+j]===v)),"hash table parameters");
}

export function cacheModels(ctx:RecordIndex,owner:RecordScope){
  const source=owner.source(),rows:Row=[],lines:Row=[],file=basename(owner.file,".rs");
  const types=solverTypes(ctx,owner);
  checkHashMap(owner,"HashMap");
  signature(owner,"use std::collections::{BTreeMap,btree_map};");
  signature(owner,"use rustc_type_ir::data_structures::HashMap;");
  signature(owner,"use stack::{Stack,StackDepth,StackEntry};");
  rows.push("use std::collections::BTreeMap;","use rustc_type_ir::data_structures::HashMap;","use stack::StackDepth;");
  lines.push("import { BTreeMap, HashMap, StackDepth, u32, PathsToNested, Cx, usize } from "+quote("./"+file+".solver")+";","");
  function record(name:string,pattern:string,output:string){
    const item=source.items.get(name);
    need(item,"evaluation record "+name);
    requireShape(item.row,pattern,{});
    rows.push(...item.row);lines.push(output);
  }
  function operation(name:string,id:string,pattern:string,output:string){
    const header="impl "+name+" {";
    const blocks=source.implementations.filter(d=>shape(d.row.slice(0,d.row.indexOf("{")+1),header));
    need(blocks.length===1,"evaluation impl "+name);
    const r=blocks[0].row,methods=[...members(r,r.indexOf("{"))].filter(m=>m.row[m.start+1]===id);
    need(methods.length===1,"evaluation operation "+id);
    const a:Capture={};
    requireShape(methods[0].row,pattern,a);
    rows.push(header,...methods[0].row,"}");
    lines.push(substitute(output,a));
  }
  record("HeadUsages",`#[derive(Default,Debug,Clone,Copy,PartialEq,Eq)]
    struct HeadUsages{inductive:u32,unknown:u32,coinductive:u32,forced_ambiguity:u32,}`,
    "export interface HeadUsages { inductive:u32; unknown:u32; coinductive:u32; forced_ambiguity:u32 }");
  record("AvailableDepth","#[derive(Debug,Clone,Copy,PartialEq,Eq,PartialOrd,Ord)] struct AvailableDepth(usize);",
    `export class AvailableDepth {
    constructor(readonly _0: usize) { usize(_0) }`);
  operation("AvailableDepth","cache_entry_is_applicable",
    "fn cache_entry_is_applicable(self,@depth:RequiredDepth)->bool{self.0>=@depth.0}",
    `    cache_entry_is_applicable(this: this, @depth: RequiredDepth): boolean {
        return this._0 >= @depth
    }
}`);
  record("RequiredDepth","#[derive(Debug,Clone,Copy,PartialEq,Eq,PartialOrd,Ord,Hash)] pub struct RequiredDepth(pub usize);",
    "export type RequiredDepth = usize;");
  record("CycleHead","#[derive(Clone,Copy,Debug)] struct CycleHead{paths_to_head:PathsToNested,usages:HeadUsages,}",
    "export interface CycleHead { paths_to_head:PathsToNested; usages:HeadUsages }");
  record("CycleHeads","#[derive(Clone,Debug,Default)] struct CycleHeads{heads:BTreeMap<StackDepth,CycleHead>,}",
    `export class CycleHeads {
    heads = BTreeMap.new<StackDepth,CycleHead>();`);
  operation("CycleHeads","is_empty","fn is_empty(&self)->bool{self.heads.is_empty()}",
    `    is_empty(this: this): boolean { return this.heads.is_empty() }
}`);
  record("NestedGoals","#[derive_where(Debug,Default,Clone;X:Cx)] struct NestedGoals<X:Cx>{nested_goals:HashMap<X::Input,PathsToNested>,}",
    "export interface NestedGoals<X extends Cx> { nested_goals:HashMap<X[\"Input\"],PathsToNested> }");
  record("EvaluationResult",`#[derive_where(Debug;X:Cx)] struct EvaluationResult<X:Cx>{
     encountered_overflow:bool,required_depth:RequiredDepth,heads:CycleHeads,nested_goals:NestedGoals<X>,result:X::Result,}`,
    `export interface EvaluationResult<X extends Cx> {
    encountered_overflow: boolean;
    required_depth: RequiredDepth;
    heads: CycleHeads;
    nested_goals: NestedGoals<X>;
    result: X["Result"];
}`);
  const rust=rows.join(" "),ts=lines.join("\n")+"\n";
  const report=checkSimilarity(owner.id+"::EvaluationResult",rust,ts);
  return {types,rust,ts,report,spec:ctx.provide(owner,"cache",ts)};
}

export function solverImports(ctx:RecordIndex,resolve:ResolveUse,uses:Use[],expected:Row){
  const s=ctx.scope,owner=s.parent?.();
  need(owner&&owner.id==="rustc_type_ir::search_graph","solver declarations");
  need(uses.map(u=>u.local).join()===expected.join(),"solver imports");
  for(const u of uses){
    const b=s.find([u.local]);
    need(!u.glob&&!u.vis&&u.path.at(-1)===u.local&&b&&sameBinding(s.find(u.path),b),"solver binding "+u.local);
    if(u.local==="derive_where"){
      const dep=resolve.deriveType?.(u);
      need(dep?.attribute&&dep.name===u.local&&b.owner.registry==="derive-where-1.7.0","solver derive");
    }else if(!["HashMap","Index","IndexVec"].includes(u.local)){
      need(b.owner.id===owner.id&&b.name===u.local,"solver type "+u.local);
    }
  }
  need(s.prelude("Option")&&s.prelude("Some")&&s.prelude("None")&&s.prelude("Default"),"solver prelude");
  return owner;
}

export function solverCache(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["mk_tracked","EvaluationResult","Cx","RequiredDepth","get_tracked","derive_where"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["struct","impl"]);
  need(plan?.items.map(e=>e.kind).join()==="struct,struct,struct,struct,struct,impl","tracked cache items");
  const ctx=resolve.recordIndex(),s=ctx.scope,{items,notes}=plan;
  const owner=solverImports(ctx,resolve,plan.groups.flat(),["derive_where","AvailableDepth","Cx","NestedGoals","RequiredDepth","HashMap","EvaluationResult"]);
  const hasher=s.find(["rustc_hash","FxBuildHasher"]);
  const table=owner.find(["HashMap"]);
  need(table&&hasher?.owner.registry==="rustc-hash-2.1.4"&&hasher.kind==="struct"&&hasher.name==="FxBuildHasher"&&
    sameBinding(s.find(["HashMap"]),table),"cache hasher");
  const {spec,types}=cacheModels(ctx,owner);
  ctx.provide(s,"inputs",`export { AvailableDepth, type NestedGoals, type EvaluationResult } from ${quote(spec)};
export { type Cx, usize as RequiredDepth } from ${quote(types)};
export { FxHashMap as HashMap, type Option, None, type bool, debug_assert, assert_eq, quoted } from "@rc2ts/linked";
`);
  const path=quote("./"+basename(s.file,".rs")+".inputs"),a:Capture={};
  const lines=[...notes(1),"import { AvailableDepth, Cx, NestedGoals, RequiredDepth } from "+path+";",
    "import { HashMap, Option, None, bool, debug_assert, assert_eq, quoted } from "+path+";",
    "import { EvaluationResult } from "+path+";",""];
  const [success,overflow,entry,data,cache,impl]=items;
  function record(d:typeof success,pattern:string,output:string){
    requireShape(d.d.row,pattern,a);
    lines.push(...notes(d.at+d.d.row.length),substitute(output,a));
  }
  const fields="nested_goals:NestedGoals<@X>,result:@X::Tracked<@X::Result>,";
  const slot=`    nested_goals: NestedGoals<@X>;
    result: @X["Tracked"];`;
  record(success,"struct @success<@X:Cx>{required_depth:RequiredDepth,"+fields+"}",
    `interface @success<@X extends Cx> {
    required_depth: RequiredDepth;
${slot}
}`);
  record(overflow,"struct @overflow<@X:Cx>{"+fields+"}",
    `interface @overflow<@X extends Cx> {
${slot}
}`);
  const derive="#[derive_where(Default;@X:Cx)]";
  // A scalar depth already has native Map equality. A separate table
  // keeps its record layout independent from the outer cache under AOT.
  record(entry,derive+`struct @entry<@X:Cx>{
    success:Option<@success<@X>>,with_overflow:HashMap<RequiredDepth,@overflow<@X>>,}`,
    `class @entry<@X extends Cx> {
    success: Option<@success<@X>> = None;
    with_overflow = new Map<RequiredDepth,@overflow<@X>>();
}`);
  record(data,`#[derive_where(Debug;@X:Cx)] pub(super) struct @data<'@a,@X:Cx>{
    pub(super) result:@X::Result,pub(super) required_depth:RequiredDepth,
    pub(super) encountered_overflow:bool,pub(super) nested_goals:&'@a NestedGoals<@X>,}`,
    `export interface @data<$@a,@X extends Cx> {
    result: @X["Result"];
    required_depth: RequiredDepth;
    encountered_overflow: bool;
    nested_goals: NestedGoals<@X>;
}`);
  record(cache,derive+"pub struct @cache<@X:Cx>{@map:HashMap<@X::Input,@entry<@X>>,}",
    `export class @cache<@X extends Cx> {
    @map: HashMap<@X["Input"],@entry<@X>> = HashMap.default();`);
  const r=impl.d.row,open=r.indexOf("{");
  requireShape(r.slice(0,open+1),"impl<@X:Cx> @cache<@X>{",a);
  const methods=[...members(r,open)];
  let pos=impl.at+open+1;
  function method(pattern:string,output:string){
    const m=methods.shift();
    need(m,"tracked cache method");
    requireShape(m.row,pattern,a);
    pos+=m.row.length;
    lines.push(...notes(pos).map(c=>"    "+c),substitute(output,a));
  }
  method("#[inline] pub const fn new()->Self{@cache{@map:HashMap::with_hasher(rustc_hash::FxBuildHasher)}}",
    `    static new<@X extends Cx>() { return new @cache<@X>() }
    static default<@X extends Cx>() { return new @cache<@X>() }`);
  const message=methods[0]?.row.find(t=>t.startsWith('"'));
  const display=message&&/^"\{(\w+):\?\}"$/.exec(message);
  need(display,"tracked debug assertion");
  a.input=display[1];
  const previous=`if let Some(@prev)=&@prev{
    @cx.assert_evaluation_is_concurrent();assert_eq!(@cx.get_tracked(&@prev.result),@evaluation.result`;
  method(`pub(super) fn @insert(&mut self,@cx:@X,@input:@X::Input,@evaluation:EvaluationResult<@X>,@dep:@X::DepNodeIndex,){
    let EvaluationResult{encountered_overflow,required_depth,heads,nested_goals,result}=@evaluation;
    debug_assert!(heads.is_empty());
    let result=@cx.mk_tracked(result,@dep);
    let @item=self.@map.entry(@input).or_default();
    if encountered_overflow{
      let @with=@overflow{nested_goals,result};
      let @prev=@item.with_overflow.insert(required_depth,@with);
      ${previous});}
    }else{
      let @prev=@item.success.replace(@success{required_depth,nested_goals,result});
      ${previous},${message});}
    }}`,
    `    @insert(this: this, @cx: @X, @input: @X["Input"], @evaluation: EvaluationResult<@X>, @dep: @X["DepNodeIndex"]) {
        let { encountered_overflow, required_depth, heads, nested_goals, result } = @evaluation;
        debug_assert(heads.is_empty());
        let tracked = @cx.mk_tracked(result, @dep);
        let @item = this.@map.entry(@input).or_default(() => new @entry<@X>());
        if (encountered_overflow) {
            let @with = { nested_goals, result: tracked };
            let @prev = @item.with_overflow.get(required_depth) ?? None;
            @item.with_overflow.set(required_depth, @with);
            if (@prev !== null) {
                @cx.assert_evaluation_is_concurrent();
                assert_eq(@cx.get_tracked(@prev.result), @evaluation.result);
            }
        } else {
            let @prev = @item.success;
            @item.success = { required_depth, nested_goals, result: tracked };
            if (@prev !== null) {
                @cx.assert_evaluation_is_concurrent();
                assert_eq(@cx.get_tracked(@prev.result), @evaluation.result, typeof @input === "string" ? quoted(@input) : String(@input));
            }
        }
    }`);
  const pass="@candidate(nested_goals)";
  method(`pub(super) fn @get<'@a>(&'@a self,@cx:@X,@input:@X::Input,@available:AvailableDepth,
    mut @candidate:impl FnMut(&NestedGoals<@X>)->bool,)->Option<@data<'@a,@X>>{
    let @item=self.@map.get(&@input)?;
    if let Some(@success{required_depth,ref nested_goals,ref result})=@item.success
      && @available.cache_entry_is_applicable(required_depth)&&${pass}{
        return Some(@data{result:@cx.get_tracked(&result),required_depth,encountered_overflow:false,nested_goals,});}
    let @additional=RequiredDepth(@available.0);
    if let Some(@overflow{nested_goals,result})=@item.with_overflow.get(&@additional)&&${pass}{
      return Some(@data{result:@cx.get_tracked(result),required_depth:@additional,encountered_overflow:true,nested_goals,});}
    None}`,
    `    @get<$@a>(this: this, @cx: @X, @input: @X["Input"], @available: AvailableDepth,
            @candidate: (v: NestedGoals<@X>) => bool): Option<@data<$@a,@X>> {
        let @item = this.@map.get(@input)?.value ?? None;
        if (@item === null) return None;
        if (@item.success !== null) {
            let { required_depth, nested_goals, result } = @item.success;
            if (@available.cache_entry_is_applicable(required_depth) && @candidate(nested_goals)) {
                return { result: @cx.get_tracked(result), required_depth, encountered_overflow: false, nested_goals };
            }
        }
        let @additional = RequiredDepth(@available._0);
        let @with = @item.with_overflow.get(@additional) ?? None;
        if (@with !== null) {
            let { nested_goals, result } = @with;
            if (@candidate(nested_goals)) {
                return { result: @cx.get_tracked(result), required_depth: @additional, encountered_overflow: true, nested_goals };
            }
        }
        return None
    }`);
  need(!methods.length&&pos===impl.at+r.length-1,"complete tracked cache methods");
  distinct([a.X,a.cache,a.success,a.entry,a.data,a.overflow,"Cx","Map","HashMap","EvaluationResult","AvailableDepth","RequiredDepth","NestedGoals"]);
  distinct([a.cx,a.input,a.evaluation,a.dep,a.item,a.with,a.prev,"tracked","result","required_depth","nested_goals","heads",
    "encountered_overflow","quoted","String","assert_eq","debug_assert","None",a.entry]);
  distinct([a.get,a.insert,a.map]);
  distinct([a.cx,a.input,a.available,a.candidate,a.item,a.additional,a.with,"result","required_depth","nested_goals","None","RequiredDepth"]);
  return [...lines,"}",...notes(Infinity),""].join("\n");
}

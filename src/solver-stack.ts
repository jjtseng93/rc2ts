// A stack of borrowed evaluation records. Project the input types from
// the solver declarations shared with the tracked result cache.
import {basename} from "node:path";
import {implementationItems} from "./associated-impl-syntax";
import {definition,distinct} from "./expansion-bridge";
import {orderableIndex} from "./index-type";
import type {Row} from "./item-syntax";
import {signature,variantTags} from "./lint-handler";
import {members} from "./receiver-types";
import type {RecordScope} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {cacheModels,solverImports} from "./solver-cache";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";
import {substitute} from "./visitor-walker";

function stackStorage(s:RecordScope){
  need(s.find(["Index"])?.external==="core::ops::index::Index","stack index trait");
  const v=definition(s,"IndexVec","struct","rustc_index::vec");
  const slice=definition(v,"IndexSlice","struct","rustc_index::slice");
  signature(v,"pub fn push(&mut self,d:T)->I{let idx=self.next_index();self.raw.push(d);idx}");
  signature(v,"pub fn pop(&mut self)->Option<T>{self.raw.pop()}");
  signature(v,"fn deref(&self)->&Self::Target{self.as_slice()}");
  signature(v,"fn deref_mut(&mut self)->&mut Self::Target{self.as_mut_slice()}");
  signature(slice,"pub const fn is_empty(&self)->bool{self.raw.is_empty()}");
  signature(slice,"pub const fn len(&self)->usize{self.raw.len()}");
  signature(slice,"pub fn next_index(&self)->I{I::new(self.len())}");
  signature(slice,"pub fn last_index(&self)->Option<I>{self.len().checked_sub(1).map(I::new)}");
  signature(slice,"pub fn iter(&self)->slice::Iter<'_,T>{self.raw.iter()}");
  signature(slice,`pub fn iter_enumerated(&self)->impl DoubleEndedIterator<Item=(I,&T)>+ExactSizeIterator{
    let _=I::new(self.len()); self.raw.iter().enumerate().map(|(n,t)|(I::new(n),t)) }`);
  signature(slice,"fn index(&self,index:R)->&Self::Output{&self.raw[index.into_slice_idx()]}");
}

// Keep the original visibility for resolution. Only the layout matcher
// consumes the normalized form of the expanded pub(super) declarations.
function indexLayout(s:RecordScope,row:Row,name:string){
  const exp=s.quoted?.(["rustc_index","newtype_index"],row.slice(5,-1));
  need(exp,"ordered index expansion");
  const tokens:Row=[];
  for(let i=0;i<exp.length;i++){
    tokens.push(exp[i]);
    if(exp[i]==="pub"&&exp[i+1]==="("){
      need(exp[i+2]==="super"&&exp[i+3]===")","restricted index");
      i+=3;
    }
  }
  const schema=orderableIndex(name,{origin:"rustc_index_macros::newtype_index",tokens},false);
  need(schema,"ordered index layout");
  return schema.max;
}

export function solverStack(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["IndexVec","newtype_index","CandidateHeadUsages","CycleHeads","derive_where"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["!","struct","impl"]);
  need(plan?.items.map(e=>e.kind).join()==="rustc_index,struct,impl,struct,impl,impl","indexed stack items");
  const ctx=resolve.recordIndex(),s=ctx.scope,{items,notes}=plan;
  const names=["AvailableDepth","CandidateHeadUsages","Cx","CycleHeads","HeadUsages","NestedGoals","PathKind","RequiredDepth"];
  const owner=solverImports(ctx,resolve,plan.groups.flat(),["Index","derive_where","IndexVec",...names]);
  stackStorage(s);
  const {spec,types}=cacheModels(ctx,owner);
  const candidate=owner.source().items.get("CandidateHeadUsages"),kind=owner.source().items.get("PathKind");
  need(candidate&&kind&&resolve.cfg,"solver state");
  requireShape(candidate.row,`#[derive(Debug,Default)]pub struct CandidateHeadUsages{
    usages:Option<Box<HashMap<StackDepth,HeadUsages>>>,}`,{});
  requireShape(kind.row.slice(kind.start),"enum PathKind{Inductive,Unknown,Coinductive,ForcedAmbiguity,}",{});
  const path=variantTags(owner,"PathKind")+"\n";
  checkSimilarity(owner.id+"::PathKind",kind.row.join(" "),path);
  const tags=ctx.provide(owner,"path",path),q=JSON.stringify;
  ctx.provide(s,"inputs",`export { AvailableDepth, CycleHeads, type HeadUsages, type NestedGoals } from ${q(spec)};
export { type Cx, usize as RequiredDepth } from ${q(types)};
export { PathKind } from ${q(tags)};
export { type Option, type bool, type usize } from "@rc2ts/linked";
export { panic_pair as panic } from "@rc2ts/compat";
export { ObjectIndexVec as IndexVec, newtype_index } from "@rc2ts/collections";
import type { HashMap, StackDepth } from ${q(types)};
import type { HeadUsages } from ${q(spec)};
export interface CandidateHeadUsages { usages: HashMap<StackDepth,HeadUsages> | null }
export const cfg = { debug_assertions: ${resolve.cfg.has("debug_assertions")} } as const;
`);
  const [depth,entry,required,stack,impl,index]=items,a:Capture={};
  requireShape(depth.d.row,"rustc_index::newtype_index!{#[orderable]#[gate_rustc_only]pub(super)struct @depth{}}",a);
  need(owner.find([a.depth])?.owner.id===s.id,"solver index binding");
  const max=indexLayout(s,depth.d.row,a.depth);
  const imports=["IndexVec","newtype_index","Option","cfg","panic","bool","usize",...names];
  const lines=[...notes(depth.at),"import { "+imports.join(", ")+" } from "+q("./"+basename(s.file,".rs")+".inputs")+";","",
    "export type "+a.depth+" = usize;","export const "+a.depth+" = newtype_index("+max+");",""];
  function emit(d:typeof depth,pattern:string,template:string){
    requireShape(d.d.row,pattern,a);
    const text=substitute(template,a);
    if(d===entry){
      const [head,...fields]=text.split("\n");
      lines.push(...notes(d.at+d.d.row.indexOf("{")+1),head);
      for(const [i,t] of d.d.row.entries()){
        if(t==="pub"&&d.d.row[i+1]!=="(")lines.push(...notes(d.at+i+1).map(c=>"    "+c),fields.shift()!);
      }
      need(fields.length===1,"entry fields");
      lines.push(...notes(d.at+d.d.row.length),fields[0],"");
    }else lines.push(...notes(d.at+d.d.row.length),text,"");
  }
  emit(entry,`#[derive_where(Debug;@X:Cx)]pub(super)struct @entry<@X:Cx>{
    pub @input:@X::Input,pub @step:PathKind,pub @available:AvailableDepth,pub @min:AvailableDepth,
    pub @provisional:Option<@X::Result>,pub @heads:CycleHeads,pub @overflow:bool,pub @usages:Option<HeadUsages>,
    pub @candidate:Option<CandidateHeadUsages>,pub @nested:NestedGoals<@X>,}`,
    `export interface @entry<@X extends Cx> {
    @input: @X["Input"];
    @step: PathKind;
    @available: AvailableDepth;
    @min: AvailableDepth;
    @provisional: Option<@X["Result"]>;
    @heads: CycleHeads;
    @overflow: bool;
    @usages: Option<HeadUsages>;
    @candidate: Option<CandidateHeadUsages>;
    @nested: NestedGoals<@X>;
}`);
  emit(required,`impl<@X:Cx>@entry<@X>{
    pub(super)fn @required(&self)->RequiredDepth{RequiredDepth(self.@available.0-self.@min.0)}}`,
    `export function @required<@X extends Cx>(self: @entry<@X>): RequiredDepth {
    return RequiredDepth(self.@available._0 - self.@min._0)
}`);
  emit(stack,`#[derive_where(Default;@X:Cx)]pub(super)struct @stack<@X:Cx>{
    @entries:IndexVec<@depth,@entry<@X>>,}`,
    `interface @stack<@X extends Cx> {
    @entries: IndexVec<@depth,@entry<@X>>;
}
export const @stack = {
    default<@X extends Cx>() {
        const self: @stack<@X> = { @entries: IndexVec.new(@depth) };
        return {`);
  const r=impl.d.row,open=r.indexOf("{"),methods=[...members(r,open)];
  requireShape(r.slice(0,open+1),"impl<@X:Cx>@stack<@X>{",a);
  let pos=impl.at+open+1;
  function method(pattern:string,template:string){
    const m=methods.shift();
    need(m,"indexed stack operation");
    requireShape(m.row,"pub(super) fn "+pattern,a);
    pos+=m.row.length;
    lines.push(...notes(pos).map(c=>"            "+c),"            "+substitute(template,a)+",");
  }
  method("@empty(&self)->bool{self.@entries.is_empty()}","@empty(): bool { return self.@entries.is_empty() }");
  method("@len(&self)->usize{self.@entries.len()}","@len(): usize { return self.@entries.len() }");
  method("@last(&self)->Option<&@entry<@X>>{self.@entries.raw.last()}",
    "@last(): Option<@entry<@X>> { return self.@entries.raw.last() }");
  method("@mut(&mut self)->Option<&mut @entry<@X>>{self.@entries.raw.last_mut()}",
    "@mut(): Option<@entry<@X>> { return self.@entries.raw.last_mut() }");
  method(`@pair(&mut self)->Option<(@depth,&mut @entry<@X>)>{
    self.@entries.last_index().map(|@idx|(@idx,&mut self.@entries[@idx]))}`,
    `@pair(): Option<{ _0: @depth, _1: @entry<@X> }> {
                return self.@entries.last_index().map(@idx => ({ _0: @idx, _1: self.@entries.index(@idx) }))
            }`);
  method("@next(&self)->@depth{self.@entries.next_index()}","@next(): @depth { return self.@entries.next_index() }");
  const message=methods[0]?.row.find(t=>t.startsWith('"'));
  const capture=message&&/^"[^"{}\\]*\{(\w+):\?\}[^"{}\\]*\{:\?\}[^"{}\\]*"$/.exec(message);
  need(capture,"duplicate entry diagnostic");
  a.value=capture[1];
  method(`@push(&mut self,@value:@entry<@X>)->@depth{
    if cfg!(debug_assertions)&&self.@entries.iter().any(|@e|@e.@input==@value.@input){
      panic!(${message},self.@entries);}self.@entries.push(@value)}`,
    `@push(@value: @entry<@X>): @depth {
                if (cfg.debug_assertions && self.@entries.iter().any(@e => @e.@input === @value.@input)) {
                    panic(${message}, @value, self.@entries);
                }
                return self.@entries.push(@value)
            }`);
  method("@pop(&mut self)->@entry<@X>{self.@entries.pop().unwrap()}",
    "@pop(): @entry<@X> { return self.@entries.pop().unwrap() }");
  method(`@cycle(&self,@head:@depth)->impl Iterator<Item=PathKind>{
    self.@entries.raw[@head.index()+1..].iter().map(|@item|@item.@step)}`,
    `@cycle(@head: @depth): IterableIterator<PathKind> {
                return self.@entries.raw.suffix(@head + 1).iter().map(@item => @item.@step)
            }`);
  method("@iter(&self)->impl Iterator<Item=&@entry<@X>>{self.@entries.iter()}",
    "@iter(): IterableIterator<@entry<@X>> { return self.@entries.iter() }");
  method(`@find(&self,@key:@X::Input)->Option<@depth>{
    self.@entries.iter_enumerated().find(|(_,@v)|@v.@input==@key).map(|(@i,_)|@i)}`,
    `@find(@key: @X["Input"]): Option<@depth> {
                return self.@entries.iter_enumerated().find(({ _1: @v }) => @v.@input === @key).map(({ _0: @i }) => @i)
            }`);
  need(!methods.length&&pos===impl.at+r.length-1,"complete stack impl");
  emit(index,`impl<@X:Cx>Index<@depth>for @stack<@X>{
      type Output=@entry<@X>;fn index(&self,@index:@depth)->&@entry<@X>{&self.@entries[@index]}}`,
    `            index(@index: @depth): @entry<@X> { return self.@entries.index(@index) }
        }
    }
}`);
  distinct([...imports,a.depth,a.stack,a.entry,a.required,a.X,"IterableIterator"]);
  distinct([a.input,a.step,a.available,a.min,a.provisional,a.heads,a.overflow,a.usages,a.candidate,a.nested]);
  distinct([a.empty,a.len,a.last,a.mut,a.pair,a.next,a.push,a.pop,a.cycle,a.iter,a.find,"index"]);
  distinct([a.value,a.e,"cfg","panic","self"]);
  distinct([a.key,a.v,"self"]);
  for(const id of [a.idx,a.head,a.index])distinct([id,"self"]);
  return [...lines,...notes(Infinity)].join("\n");
}

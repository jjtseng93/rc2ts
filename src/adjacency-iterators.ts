// Indexed adjacency lists with two direction policies. The table contains
// edge ids only, so adding a record later cannot change an existing view.
import {bind,inside,print,read,type Captures} from "./choice-head";
import {binding} from "./flow-bindings";
import {same} from "./query-contract";
import {signature} from "./lint-handler";
import {indexedStorage} from "./indexed-schema";
import {recordFields,typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import type {Row} from "./item-syntax";
import {successorContract} from "./traversal-contract";
import {need} from "./traversal-model";
import {readDirective,type Directives} from "./use";

function inputs(ctx:RecordIndex,imports:Directives,a:Captures){
  const {scope}=ctx,names=new Set(["IndexVec",a.module[0],a.node[0],a.key[0],a.edge[0],a.store[0]]);
  for(const u of imports.uses){
    need(!u.vis&&!u.glob&&!u.extern&&u.local===u.path.at(-1)&&names.delete(u.local),"adjacency import");
    same(scope,u.path.join("::"),binding(scope,u.local));
  }
  need(!names.size&&!imports.modules.length&&["Iterator","Option","Some","None","Copy","Clone","Debug","debug_assert"].every(k=>scope.prelude(k))&&
    !scope.macro(["debug_assert"])&&scope.primitive("usize")&&scope.primitive("bool"),"adjacency prelude");
  const vec=binding(scope,"IndexVec","struct"),idx=binding(vec.owner,"Idx","trait");
  need(indexedStorage(vec,idx).has("usize"),"index vector");
  signature(vec.owner,"pub fn from_elem<S>(elem:T,universe:&IndexSlice<I,S>)->Self where T:Clone,{IndexVec::from_raw(vec![elem;universe.len()])}");
  signature(vec.owner,"pub fn from_elem_n(elem:T,n:usize)->Self where T:Clone,{IndexVec::from_raw(vec![elem;n])}");
  signature(vec.owner,"pub raw:Vec<T>,");
  signature(binding(vec.owner,"IndexSlice","struct").owner,
    "pub fn iter_enumerated(&self)->impl DoubleEndedIterator<Item=(I,&T)>+ExactSizeIterator{let _=I::new(self.len());self.raw.iter().enumerate().map(|(n,t)|(I::new(n),t))}");
  const node=binding(scope,a.node[0],"struct"),key=binding(scope,a.key[0],"struct"),
    edge=binding(scope,a.edge[0],"struct"),store=binding(scope,a.store[0],"struct"),owner=store.owner;
  need(node.indexType&&node.indexMax&&owner===scope.parent?.()&&key.owner===owner,"index data");
  same(owner,vec.name,vec);same(owner,edge.name,edge);same(edge.owner,node.name,node);
  const fields=edge.owner.source().items.get(edge.name)!.row;
  const record=recordFields(fields.slice(fields.indexOf("{")+1,-1));
  for(const [id] of [a.source,a.target]){
    const field=record.get(id);
    need(field?.type.join("")===node.name&&scope.accessible(edge.owner,field.vis),"edge endpoint");
  }
  // The set's Index impl must be an immutable, direct delegation. The raw
  // backing slice remains borrowed and each lookup checks its bounds.
  const d=owner.source().items.get(store.name)!;
  const shape=read(d.row.slice(d.start),"struct @store<'@s>{@rows:IndexVec<@key,@edge<'@s>>,}",a);
  signature(owner,print(shape,"impl<'@s> Index<@key> for @store<'@s>{type Output=@edge<'@s>;fn index(&self,i:@key)->&Self::Output{&self.@rows[i]}}"));
  signature(owner,"use std::ops::Index;");
  const graph=successorContract(ctx,a.module[0],idx,true);
  ctx.provide(scope,"imports",`import { Slots, newtype_index, type Index } from "@rc2ts/collections";
export { type usize, Iter, slotAt as at, bounds } from "@rc2ts/collections";
export { type Option, Some, None, debug_assert, type bool } from "@rc2ts/compat";
export interface Iterator<T> { next(): T | null; }
export type * as ${typeName(a.module[0])} from ${JSON.stringify(graph.publish())};
`+print(a,`export type @node = Index<"@node">;
export const @node = newtype_index<@node>(${node.indexMax});
export type @key = number & { private_use_as_methods_instead: "@key" };
export interface @edge<@lt> { readonly @source: @node; readonly @target: @node }
export interface @store<@lt> {
    readonly @rows: {
        readonly raw: readonly @edge<@lt>[];
        len(): number;
        iter_enumerated(): { rev(): Iterable<{ index: @key; value: @edge<@lt> }> };
    };
}
export type IndexVec<I extends number,T> = Slots<I,NonNullable<T>>;
export const IndexVec: {
    from_elem_n(value: @key | null, n: number): Slots<@node,@key>;
    from_elem(value: @key | null, src: { len(): number }): Slots<@key,@key>;
} = Slots;
`));
}

// Each policy can select either endpoint, independently for start and
// end. Resolve the actual returned argument rather than its spelling.
function policy(a:Captures,which:Row,body:Row){
  const m=read(inside(body),`
    fn @start(@s1:@node,@s2:@node)->@node{@sr}
    fn @end(@e1:@node,@e2:@node)->@node{@er}
    fn @test()->bool{@@flag}`,a);
  for(const [l,r,v] of [[m.s1,m.s2,m.sr],[m.e1,m.e2,m.er]]){
    need(l[0]!==r[0]&&(v[0]===l[0]||v[0]===r[0]),"unknown endpoint");
  }
  need(["true","false"].includes(m.flag[0]),"constant direction");
  return print({...m,which},`export class @which implements @policy {
    @start(@s1: @node, @s2: @node): @node {
        return @sr;
    }
    @end(@e1: @node, @e2: @node): @node {
        return @er;
    }
    @test(): bool {
        return ${m.flag[0]};
    }
}`);
}

function declaration(row:Row){
  const head=bind(row,`
    pub(crate) struct @graph<@param:@policy>{
      @dir:@param,@first:IndexVec<@node,Option<@key>>,@links:IndexVec<@key,Option<@key>>,
    }
    pub(crate) type @left=@graph<@one>;
    pub(crate) type @right=@graph<@two>;
    pub(crate) trait @policy:Copy+'static{
      fn @start(@x:@node,@y:@node)->@node;
      fn @end(@x:@node,@y:@node)->@node;
      fn @test()->bool;
    }
    #[derive(Copy,Clone,Debug)] pub(crate) struct @one;
    impl @policy for @one @@firstPolicy
    #[derive(Copy,Clone,Debug)] pub(crate) struct @two;
    impl @policy for @two @@secondPolicy
    impl<@param:@policy>@graph<@param> @@builder
    @@@rest`);
  if(!head)return;
  const graph=read(inside(head.builder),`
    pub(crate) fn @init(@direction:@param,@set:&@store<'_>,@count:usize,)->Self{
      let mut @first=IndexVec::from_elem_n(None,@count);
      let mut @links=IndexVec::from_elem(None,&@set.@rows);
      for (@i,@v) in @set.@rows.iter_enumerated().rev(){
        let @head=&mut @first[@param::@start(@v.@source, @v.@target)];
        let @next=&mut @links[@i];
        debug_assert!(@next.is_none());
        *@next=*@head;
        *@head=Some(@i);
      }
      Self{@dir:@direction,@first,@links}
    }
    pub(crate) fn @viewOf<'@borrow,'@lt>(&'@borrow self,@set:&'@borrow @store<'@lt>,@special:@node,)->@view<'@borrow,'@lt,@param>{
      @view::@build(@set,self,@special)
    }
    pub(crate) fn @test(&self)->bool{@param::@test()}
    pub(crate) fn @listOf<'@borrow,'@lt>(&'@borrow self,@from:@node,@data:&'@borrow @store<'@lt>,)->@list<'@borrow,'@lt,@param>{
      @list{@owner:self,@data,@cursor:self.@first[@from]}
    }
    pub(crate) fn @rangeOf(&self)->@range{
      @range{@at:0,@limit:self.@first.len()}
    }`,head);
  const cursors=read(graph.rest,`
    pub(crate) struct @list<'@borrow,'@lt,@param:@policy>{
      @owner:&'@borrow @graph<@param>,@data:&'@borrow @store<'@lt>,@cursor:Option<@key>,
    }
    impl<'@borrow,'@lt,@param:@policy> Iterator for @list<'@borrow,'@lt,@param>{
      type Item=&'@borrow @edge<'@lt>;
      fn next(&mut self)->Option<Self::Item>{
        if let Some(@p)=self.@cursor{
          self.@cursor=self.@owner.@links[@p];
          Some(&self.@data[@p])
        }else{None}
      }
    }
    pub(crate) struct @range{@at:usize,@limit:usize,}
    impl Iterator for @range{
      type Item=@node;
      fn next(&mut self)->Option<Self::Item>{
        if self.@at<self.@limit{
          let @ret=@node::from_usize(self.@at);
          self.@at+=1;
          Some(@ret)
        }else{None}
      }
    }
    @@@adaptor`,graph);
  return read(cursors.adaptor,`
    pub(crate) struct @view<'@borrow,'@lt,@param:@policy>{
      @set:&'@borrow @store<'@lt>,@base:&'@borrow @graph<@param>,@special:@node,
    }
    impl<'@borrow,'@lt,@param:@policy>@view<'@borrow,'@lt,@param>{
      pub(crate) fn @build(@set:&'@borrow @store<'@lt>,@base:&'@borrow @graph<@param>,@special:@node,)->Self{
        Self{@set,@base,@special}
      }
      pub(crate) fn @out(&self,@from:@node)->@iter<'@borrow,'@lt,@param>{
        if @from==self.@special&&@param::@test(){
          @iter::@all(self.@base.@rangeOf())
        }else{
          @iter::@some(self.@base.@listOf(@from,self.@set),)
        }
      }
    }
    pub(crate) enum @iter<'@borrow,'@lt,@param:@policy>{
      @all(@range),@some(@list<'@borrow,'@lt,@param>),
    }
    impl<'@borrow,'@lt,@param:@policy> Iterator for @iter<'@borrow,'@lt,@param>{
      type Item=@node;
      fn next(&mut self)->Option<Self::Item>{
        match self{
          @iter::@all(@edges)=>{@edges.next()}
          @iter::@some(@edges)=>{@edges.next().map(|@v|@param::@end(@v.@source, @v.@target))}
        }
      }
    }
    impl<'@borrow,'@lt,@param:@policy>@module::DirectedGraph for @view<'@borrow,'@lt,@param>{
      type Node=@node;
      fn num_nodes(&self)->usize{self.@base.@first.len()}
    }
    impl<'@borrow,'@lt,@param:@policy>@module::Successors for @view<'@borrow,'@lt,@param>{
      fn successors(&self,@id:Self::Node)->impl Iterator<Item=Self::Node>{self.@out(@id)}
    }`,cursors);
}

export function adjacencyIterators(tokens:Row,get:()=>RecordIndex){
  if(!["IndexVec","from_elem","rev","DirectedGraph","Successors","Iterator","is_none"].every(t=>tokens.includes(t)))return;
  const groups=new Map<string,string[]>(),row:Row=[],imports:Directives={uses:[],modules:[]};
  let pending:Row=[];
  for(const t of tokens){
    if(t.startsWith("//")){pending.push(t);continue;}
    if(pending.length){
      const key=row.length?t:"";
      const list=groups.get(key)??[];
      list.push(pending.join("\n"));groups.set(key,list);pending=[];
    }
    row.push(t);
  }
  let pos=0;
  while(row[pos]==="use"){
    const end=readDirective(row,pos,imports);
    need(end>pos,"graph import");pos=end;
  }
  const a=declaration(row.slice(pos));
  if(!a)return;
  const policies=[policy(a,a.one,a.firstPolicy),policy(a,a.two,a.secondPolicy)];
  const ctx=get();
  inputs(ctx,imports,a);
  for(const name of ["graph","list","range","view","iter"])a[name+"Data"]=[typeName(a[name][0])+"Data"];
  a.viewBase=[typeName(a.view[0])+"Base"];
  const note=(key:string,spaces=0)=>{
    const text=groups.get(key)?.shift(),pad=" ".repeat(spaces);
    return text?pad+text.replaceAll("\n","\n"+pad)+"\n":"";
  };
  const render=(strings:TemplateStringsArray,...values:string[])=>strings.map((s,i)=>print(a,s)+(values[i]??"")).join("");
  // Keep the two policy receivers distinct for Native AOT. Both branches
  // dispatch through the supplied instance. The endpoint choice is not
  // assumed to follow the marker name.
  const pair=(name:string,[id]:Row)=>name===id?name:name+": "+typeName(id);
  const binding="{"+pair("index",a.i)+", "+pair("value",a.v)+"}";
  const main=render`import { at, bounds, @module, IndexVec, @node, @edge, @key, @store, Iterator, Iter, Option, None, Some, usize, bool, debug_assert } from ${JSON.stringify(ctx.relative(ctx.scope,"imports"))};

${note("pub")}interface @graphData<@param extends @policy> {
    @dir: @param,
    @first: IndexVec<@node, Option<@key>>,
    @links: IndexVec<@key, Option<@key>>,
}

export type @left = @graph<@one>;
export type @right = @graph<@two>;

${note("pub")}export interface @policy {
    @start(@x: @node, @y: @node): @node;
    @end(@x: @node, @y: @node): @node;
    @test(): bool;
}

${note("#")}${policies[0]}

${note("#")}${policies[1]}

export class @graph<@param extends @policy> {
    constructor(readonly self: @graphData<@param>) {}
${note("pub",4)}    static @init<@param extends @policy>(
        @direction: @param,
        @set: @store<unknown>,
        @count: usize,
    ) {
        const @param = @direction;
        let @first = IndexVec.from_elem_n(None, @count);
        let @links = IndexVec.from_elem(None, @set.@rows);

        for (const ${binding} of @set.@rows.iter_enumerated().rev()) {
            let @head = @first.at_mut(@param.@start(@v.@source, @v.@target));
            let @next = @links.at_mut(@i);
            debug_assert(@next.is_none());
            @next.value = @head.value;
            @head.value = Some(@i);
        }
        return new @graph({ @dir:@direction, @first, @links });
    }

${note("pub",4)}    @viewOf<@lt>(
        @set: @store<@lt>,
        @special: @node,
    ): @view<@lt, @param> {
        return @view.@build(@set, this, @special);
    }

    @test(): bool {
        const @param = this.self.@dir;
        if (@param instanceof @one) return @param.@test();
        return @param.@test();
    }

${note("pub",4)}    @listOf<@lt>(
        @from: @node,
        @data: @store<@lt>,
    ): @list<@lt, @param> {
        return new @list({@owner: this, @data, @cursor: this.self.@first.at(@from)});
    }
${note("pub",4)}    @rangeOf(): @range {
        return new @range({@at:0,@limit:this.self.@first.len()});
    }
}

interface @listData<@lt,@param extends @policy> {
    @owner:@graph<@param>,
    @data:@store<@lt>,
    @cursor:Option<@key>,
}
export class @list<@lt, @param extends @policy> implements Iterator<@edge<@lt>> {
    constructor(readonly self:@listData<@lt,@param>){}
    next(): Option<@edge<@lt>> {
        const { self } = this;
        const @p = self.@cursor;
        if (@p !== None) {
            self.@cursor = at(self.@owner.self.@links, @p);
            return Some(self.@data.@rows.raw.at(@p) ?? bounds());
        } else {
            return None;
        }
    }
}

interface @rangeData {
    @at:usize,
    @limit:usize,
}
export class @range implements Iterator<@node> {
    constructor(readonly self:@rangeData) { }
    next(): Option<@node> {
        const { self } = this;
        if (self.@at < self.@limit) {
            let @ret = @node.from_usize(self.@at);
            self.@at += 1;
            return Some(@ret);
        } else {
            return None;
        }
    }
}

${note("pub")}interface @viewData<@lt,@param extends @policy> {
    @set:@store<@lt>,
    @base:@graph<@param>,
    @special:@node,
}
class @viewBase<@lt,@param extends @policy>{
    constructor(readonly self:@viewData<@lt,@param>){}
${note("pub",4)}    static @build<@lt,@param extends @policy>(
        @set: @store<@lt>,
        @base: @graph<@param>,
        @special: @node,
    ) {
        return new @view({@set, @base, @special});
    }
${note("pub",4)}    @out(@from: @node): @iter<@lt, @param> {
        const { self } = this;
${note("if",8)}        if (@from === self.@special && self.@base.@test()) {
            return new @iter({@all:self.@base.@rangeOf(), @some:null});
        } else {
${note(a.iter[0],12)}            return new @iter({@all:null,@some:self.@base.@listOf(@from,self.@set)});
        }
    }
}
type @iterData<@lt, @param extends @policy> = {@all:@range,@some:null}|{@all:null,@some:@list<@lt,@param>};
export class @iter<@lt, @param extends @policy> extends Iter<@node> {
    constructor(private @edges: @iterData<@lt, @param>) { super(); }
    next(): Option<@node> {
        const self = this.@edges;
${note(a.edges[0],8)}        if (self.@all) return self.@all.next();
        const @edges = self.@some;
        const @param = @edges.self.@owner.self.@dir;
        const @v = @edges.next();
        if (@v === None) return None;
        if (@param instanceof @one) return @param.@end(@v.@source, @v.@target);
        return @param.@end(@v.@source, @v.@target);
    }
}
export class @view<@lt, @param extends @policy> extends @viewBase<@lt,@param> implements @module.DirectedGraph, @module.Successors {
    declare Node: @node;
    num_nodes(): usize {
        return this.self.@base.self.@first.len();
    }
    successors(@id: @node): @iter<@lt, @param> {
        return this.@out(@id);
    }
}`;
  return [note("")+main,...[...groups.values()].flat(),...pending].join("\n").trimEnd()+"\n";
}

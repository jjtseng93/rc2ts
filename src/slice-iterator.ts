// Lower a chain map, an iterator over record projections and the shared
// slice-with-tail adapter it owns. Integer keys are genuine newtype indices.
import {binding} from "./flow-bindings";
import {groups,item,top} from "./fragment";
import {sameBinding} from "./input-shapes";
import {members} from "./receiver-types";
import {indent} from "./record-code";
import type {RecordIndex} from "./record-index";
import {shape,requireShape,type Capture} from "./record-repetitions";
import {groupEnd} from "./rust";
import {publicField} from "./visitor-body";
import {substitute} from "./visitor-walker";

function inputs(ctx:RecordIndex,n:Capture){
  const s=ctx.scope,key=binding(s,n.key,"struct"),place=binding(s,n.record,"struct"),elem=binding(s,n.element,"type");
  const map=s.find([n.map]),original=(k:string)=>s.find([n.crate,n.module,k]);
  if(!key.indexType||!sameBinding(original(n.key),key)||!sameBinding(original(n.record),place)||
    !sameBinding(original(n.element),elem)||!(map?.hashMap||map?.external==="rustc_hash::FxHashMap")||
    !s.prelude("Vec")||!s.prelude("Option"))throw SyntaxError("unsupported chain storage");
  requireShape(publicField(place,n.localField).type,"@key",n);
  requireShape(publicField(place,n.projection).type,"&'@life [@element<'@life>]",n);
  // A shared place's as_local returns Some(local) exactly for an empty
  // projection. Its negation is therefore a direct slice emptiness test.
  const impl=groups(place.owner.source().tokens,"impl",n.record).filter(g=>g.body.includes(n.asLocal));
  if(impl.length!==1)throw SyntaxError("ambiguous projection method");
  requireShape(item(impl[0].body,"fn",n.asLocal).tokens,`pub fn @asLocal(&self)->Option<@key>{
    match *self{@record{@localField,@projection:[]}=>Some(@localField),_=>None,}
  }`,n);
  const path=(name:string)=>ctx.typeImport(s,[n.crate,n.module,name],true);
  const source=path(n.key);
  if(path(n.element)!==source)throw SyntaxError("mismatched projection inputs");
  const local=ctx.inputs(s,[
    'import type { SharedSlice as Slice } from "@rc2ts/collections";',
    'import type { '+n.key+', '+n.element+' } from '+JSON.stringify(source)+';',
    substitute(`export interface @record<$@life> {
    readonly @localField: @key;
    readonly @projection: Slice<@element<$@life>>;
}
`,n)
  ].join("\n"));
  ctx.provide(s,"imports",[
    'export { RecordVecMap as '+n.map+', RecordVec as Vec, RecordSlice as Slice, SharedSlice, type OptionIterator as Iterator, usize } from "@rc2ts/collections";',
    'export { debug_assert, type Option, Some, None } from "@rc2ts/compat";',
    'export type { '+n.key+', '+n.element+' } from '+JSON.stringify(source)+';',
    'export type { '+n.record+' } from '+JSON.stringify(local)+';',""
  ].join("\n"));
}

const mapMethods:[string,string][]=[
  [`pub(crate) fn @insert(&mut self,@local:@key,@value:@record<'@life>){
    let mut @list=self.@storage.remove(&@value.@localField).unwrap_or_default();
    @list.push(@value);
    self.@storage.insert(@local,@list);
  }`,`public @insert(@local: @key, @value: @record<$@life>) {
    let self = this;
    let @list = self.@storage.remove(@value.@localField).unwrap_or_default();
    @list.push(@value);
    self.@storage.insert(@local, @list);
}`],
  [`pub(crate) fn @lookup(&self,@k:@key)->&[@record<'@life>]{
    self.@storage.get(&@k).map(Vec::as_slice).unwrap_or_default()
  }`,`public @lookup(@k: @key): Slice<@record<$@life>> {
    let self = this;
    return self.@storage.get(@k).map(v => Vec.as_slice(v)).unwrap_or_default();
}`],
  [`pub(crate) fn @iterate(&self,@target:@record<'@life>,)->impl Iterator<Item=(@record<'@life>,@element<'@life>)>{
    @cursor::new(self.@lookup(@target.@localField),@target)
  }`,`public @iterate(@target: @record<$@life>): Iterator<[@record<$@life>, @element<$@life>]> {
    let self = this;
    return @cursor.new(self.@lookup(@target.@localField), @target);
}`]
];

function group(t:string[],at:number,n:Capture,head:string){
  const open=top(t,"{",at),end=groupEnd(t,open);
  requireShape(t.slice(at,open),head,n);
  return {open,end,body:t.slice(open+1,end-1)};
}

export function sliceIterator(tokens:string[],get:()=>RecordIndex){
  if(!tokens.includes("Iterator")||!tokens.includes("unwrap_or_default")||!tokens.includes("as_slice"))return;
  const t:string[]=[],docs=new Map<number,string[]>();
  for(const x of tokens)if(x.startsWith("//")){
    const d=docs.get(t.length)??[];
    d.push(x);
    docs.set(t.length,d);
  }else t.push(x);
  const start=top(t,"#"),n=shape(t.slice(0,start),"use @fx::@path::@map;use @crate::@module::*;");
  if(!n)return;
  const open=top(t,"{",start);
  if(!shape(t.slice(start,open),"#[derive(Default,Debug)] pub(crate) struct @owner<'@life>",n))return;
  const end=groupEnd(t,open);
  requireShape(t.slice(open+1,end-1),"@storage:@map<@key,Vec<@record<'@life>>>,",n);
  const code=(s:string)=>substitute(s,n),m=group(t,end,n,"impl<'@life>@owner<'@life>");
  const used=new Set<number>(),lines:string[]=[];
  let i=m.open+1;
  for(const {row} of members(t.slice(0,m.end),m.open)){
    const index=mapMethods.findIndex(([pattern])=>!!shape(row,"#[inline]"+pattern,{...n}));
    if(index<0||used.has(index))throw SyntaxError("unrecognized list map method");
    used.add(index);
    const [pattern,template]=mapMethods[index];
    requireShape(row,"#[inline]"+pattern,n);
    lines.push(indent([...docs.get(i)??[],code(template)].join("\n")));
    i+=row.length;
  }
  if(used.size!==mapMethods.length)throw SyntaxError("incomplete projection map");
  const cursor=group(t,m.end,n,"struct @cursor<'@borrow,'@life>");
  requireShape(cursor.body,"@places:@adapter<'@borrow,@record<'@life>>,@offset:usize,",n);
  const ctor=group(t,cursor.end,n,"impl<'@borrow,'@life>@cursor<'@borrow,'@life>");
  requireShape(ctor.body,`#[inline]fn new(@chain:&'@borrow [@record<'@life>],@place:@record<'@life>)->Self{
    let @last=if @place.@asLocal().is_none(){Some(@place)}else{debug_assert!(@chain.is_empty());None};
    @cursor{@places:@adapter{@slice:@chain,@last},@offset:0}
  }`,n);
  const iter=group(t,ctor.end,n,"impl<'@life>Iterator for @cursor<'_,'@life>");
  requireShape(iter.body,`type Item=(@record<'@life>,@element<'@life>);
    #[inline]fn next(&mut self)->Option<(@record<'@life>,@element<'@life>)>{
      let @current=self.@places.@read()?;
      let @partial=@record{@localField:@current.@localField,@projection:&@current.@projection[..self.@offset]};
      let @elem=@current.@projection[self.@offset];
      if self.@offset==@current.@projection.len()-1{
        self.@offset=0;self.@places.@advance();
      }else{self.@offset+=1;}
      Some((@partial,@elem))
    }`,n);
  const adapter=group(t,iter.end,n,"struct @adapter<'@borrow,@T>");
  requireShape(adapter.body,"@slice:&'@borrow [@T],@last:Option<@T>,",n);
  const tail=group(t,adapter.end,n,"impl<@T:Copy>@adapter<'_,@T>");
  const at=tail.body.indexOf("@");
  if(tail.end!==t.length||at<0||tail.body.includes('"@"'))throw SyntaxError("unsupported slice binding");
  const pattern=tail.body.slice();
  pattern[at]='"@"';
  requireShape(pattern,`#[inline]fn @read(&self)->Option<@T>{
      self.@slice.first().copied().or(self.@last)
    }
    #[inline]fn @advance(&mut self){
      match self.@slice{
        [_,@rest "@" ..]=>{self.@slice=@rest;}
        []=>self.@last=None,
      }
    }`,n);
  const ctx=get();
  inputs(ctx,n);
  const temp=[n.place,n.chain,n.last].includes("it")?"$it":"it";
  const before=(at:number)=>docs.get(at)?.map(comment=>comment+"\n        ").join("")??"";
  const lastComment=before(ctor.open+1+ctor.body.indexOf("let"));
  const partialComment=before(iter.open+1+iter.body.indexOf(n.partial)-1);
  return [
    code('import { @map, Iterator, @key, Vec, @record, @element, Slice, usize, debug_assert, Option, Some, None } from ')+JSON.stringify(ctx.relative(ctx.scope,"imports"))+';',"",
    ...docs.get(start)??[],
    code(`export class @owner<$@life> {
    @storage: @map<@key, Vec<@record<$@life>>> = @map.default();
    static default<$@life>() { return new @owner<$@life>(); }
`),lines.join("\n\n"),"}","",
    ...docs.get(m.end)??[],
    code(`interface @cursor<$@borrow, $@life> {
    @places: @adapter<$@borrow, @record<$@life>>,
    @offset: usize,
}
class @cursor<$@borrow, $@life> {
    static new<$@borrow, $@life>(@chain: Slice<@record<$@life>>, @place: @record<$@life>) {
        `)+lastComment+code(`let @last;
        if (!@place.@projection.is_empty()) {
            @last = Some(@place);
        } else {
            debug_assert(@chain.is_empty());
            @last = None;
        }
        let ${temp} = new @cursor<$@borrow, $@life>();
        ${temp}.@places = new @adapter(@chain, @last);
        ${temp}.@offset = 0;
        return ${temp};
    }

    next(): Option<[@record<$@life>, @element<$@life>]> {
        let self = this;
        let @current = self.@places.@read();
        if (@current === None) return None;
        `)+partialComment+code(`let @partial = { @localField: @current.@localField, @projection: @current.@projection.prefix(self.@offset) };
        let @elem = @current.@projection.at(self.@offset);
        if (self.@offset === @current.@projection.len() - 1) {
            self.@offset = 0;
            self.@places.@advance();
        } else {
            self.@offset += 1;
        }
        return Some([@partial, @elem]);
    }
}

class @adapter<$@borrow, @T> {
    constructor(public @slice: Slice<@T>, public @last: Option<@T>) {}

    @read(): Option<@T> {
        let self = this;
        return self.@slice.first().copied().or(self.@last);
    }

    @advance() {
        let self = this;
        if (!self.@slice.is_empty()) {
            let @rest = self.@slice.tail();
            self.@slice = @rest;
        } else {
            self.@last = None;
        }
    }
}
`)
  ].join("\n");
}

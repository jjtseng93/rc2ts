import {cursorInputs} from "./cursor-inputs";
import {cursorMethod} from "./analysis-seek";
import {top} from "./fragment";
import {members} from "./receiver-types";
import {indent} from "./record-code";
import type {RecordIndex} from "./record-index";
import {requireShape,shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {substitute} from "./visitor-walker";

export function analysisCursor(tokens:string[],get:()=>RecordIndex){
  if(!tokens.includes("Deref")||!tokens.includes("map_or_else")||!tokens.includes("DenseBitSet"))return;
  const t:string[]=[],notes=new Map<number,string[]>();
  for(const tok of tokens)if(tok.startsWith("//")){
    const lines=notes.get(t.length)??[];
    lines.push(tok);
    notes.set(t.length,lines);
  }else t.push(tok);
  const open=top(t,"enum");
  const n=shape(t.slice(0,open),`use std::cmp::Ordering;
    use std::ops::Deref;
    use rustc_index::bit_set::DenseBitSet;
    use rustc_middle::@module::{self,@index,@location};
    use super::{@analysisType,@directionType,@tag,@key,@resultType};`);
  if(!n)return;
  const body=top(t,"pub",open),impl=top(t,"impl",body),begin=top(t,"{",impl),end=groupEnd(t,begin);
  requireShape(t.slice(open,body),`enum @cow<'@lt,@param>{
    @borrowed(&'@lt @param),@owned(@param),
  }
  impl<@param>Deref for @cow<'_,@param>{
    type Target=@param;
    fn deref(&self)->&@param{
      match self{
        @cow::@borrowed(@left)=>@left,
        @cow::@owned(@right)=>@right,
      }
    }
  }`,n);
  requireShape(t.slice(body,impl),`pub struct @cursor<'@borrow,'@life,@generic> where @generic:@analysisType<'@life>,{
    @body:&'@borrow @module::@bodyType<'@life>,
    @results:@cow<'@borrow,@resultType<'@life,@generic>>,
    @state:@generic::@domain,@pos:@position,@reset:bool,@mask:DenseBitSet<@index>,
  }`,n);
  requireShape(t.slice(impl,begin),"impl<'@borrow,'@life,@generic> @cursor<'@borrow,'@life,@generic> where @generic:@analysisType<'@life>,",n);
  requireShape(t.slice(end),`#[derive(Clone,Copy,Debug)]
    struct @position{@block:@index,@current:Option<@key>,}
    impl @position{
      fn @entryPos(@block:@index)->@position{@position{@block,@current:None}}
    }`,n);
  let at=begin+1;
  const names=new Set<string>();
  const methods=[...members(t.slice(0,end),begin)].map(({row})=>{
    const docs=notes.get(at)??[];
    at+=row.length;
    const name=row[row.indexOf("fn")+1];
    if(names.has(name)||name==="constructor")throw SyntaxError("duplicate cursor method "+name);
    names.add(name);
    const emit=cursorMethod(row,n);
    return ()=>[...docs,emit()].join("\n");
  });
  if(!["new",n.seek,n.access,n.seekEntry].every(id=>names.has(id)))throw SyntaxError("missing cursor method");
  const ctx=get();
  cursorInputs(ctx,n);
  const code=(s:string)=>substitute(s,n);
  return [
    code('import { Ordering, DenseBitSet, @module, @index, @location, @analysisType, @directionType, @tag, @key, @build, @resultType, assert, debug_assert_eq, Ord, Option, Some, None } from ')+JSON.stringify(ctx.relative(ctx.scope,"imports"))+';',"",
    ...notes.get(open)??[],
    code(`type @cow<$@lt, @param> = ["@borrowed", @param] | ["@owned", @param];

function deref<@param>(self: @cow<unknown, @param>): @param {
    switch (self[0]) {
        case "@borrowed": { let @left = self[1]; return @left; }
        case "@owned": { let @right = self[1]; return @right; }
    }
}
`),
    ...notes.get(body)??[],
    code(`export interface @cursor<$@borrow, $@life, @generic extends @analysisType<$@life>> {
    _@body: @module.@bodyType<$@life>,
    @results: @cow<$@borrow, @resultType<$@life, @generic>>,
    @state: @generic["@domain"],
    @pos: @position,
    @reset: boolean,
    @mask: DenseBitSet<@index>,
}

export class @cursor<$@borrow, $@life, @generic extends @analysisType<$@life>> {`),
    methods.map(render=>indent(render())).join("\n\n"),"}","",
    ...notes.get(end)??[],
    code(`interface @position {
    @block: @index,
    @current: Option<@key>,
}
namespace @position {
    export function @entryPos(@block: @index): @position {
        return { @block, @current: None };
    }
}
`),
  ].join("\n");
}

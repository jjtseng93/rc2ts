// A converged result stores the analysis beside an indexed vector of its
// associated domain. Keep the Rust struct and its impl as merged TS declarations.
import {hasStaticMethod} from "./associated-functions";
import {binding} from "./flow-bindings";
import {item,top} from "./fragment";
import {sameBinding} from "./input-shapes";
import {members,method} from "./receiver-types";
import {indent} from "./record-code";
import type {RecordIndex} from "./record-index";
import {requireShape,shape} from "./record-repetitions";
import {substitute} from "./visitor-walker";

export function analysisRecord(tokens:string[],get:()=>RecordIndex){
  if(!tokens.includes("IndexVec")||!tokens.includes("type")||!tokens.includes("where"))return;
  const t:string[]=[],notes=new Map<number,string[]>();
  for(const x of tokens)if(x.startsWith("//")){
    const lines=notes.get(t.length)??[];
    lines.push(x);
    notes.set(t.length,lines);
  }else t.push(x);
  const first=top(t,"pub"),record=top(t,"pub",first+1),impl=top(t,"impl",record),open=top(t,"{",impl);
  const n=shape(t.slice(0,first),`use rustc_index::IndexVec;
    use rustc_middle::@module::{@index,@bodyType};
    use super::{@analysisType,@factoryType};`);
  if(!n||!shape(t.slice(first,record),"pub type @alias<@param>=IndexVec<@index,@param>;",n))return;
  requireShape(t.slice(record,impl),`pub struct @name<'@life,@generic> where @generic:@analysisType<'@life>,{
    pub @analysis:@generic,pub @entries:@alias<@generic::@domain>,
  }`,n);
  requireShape(t.slice(impl,open),"impl<'@life,@generic> @name<'@life,@generic> where @generic:@analysisType<'@life>,",n);
  const ctx=get(),s=ctx.scope;
  const receiver=binding(s,n.factoryType,"struct"),owner=receiver.owner;
  const key=binding(s,n.index,"struct"),body=binding(s,n.bodyType,"struct"),trait=binding(s,n.analysisType,"trait");
  const analysis=item(trait.owner.source().tokens,"trait",trait.name);
  if(!key.indexType||!sameBinding(owner.find([n.index]),key)||!sameBinding(owner.find([n.module,n.bodyType]),body)||
    !sameBinding(owner.find([n.analysisType]),trait)||owner.find([n.name])?.owner!==s||
    ![...members(analysis.tokens,analysis.head.length)].some(d=>shape(d.row.slice(d.start),"type @domain: Clone + JoinSemiLattice;",n))||
    binding(s,"IndexVec","struct").owner.id!=="rustc_index::vec")throw SyntaxError("unresolved indexed inputs");
  const def=item(owner.source().tokens,"impl",n.factoryType);
  requireShape(def.head,"impl<'@region,'@context,@formal> @factoryType<'@region,'@context,@formal> where @formal:@analysisType<'@context>,",n);
  const methods=[...members(def.tokens,def.head.length)].map(d=>method(d));
  const ts=ctx.load(owner);
  if(!ts||!ctx.recordExport?.(owner,n.factoryType,"export class "+n.factoryType+"<"))
    throw SyntaxError("missing consuming factory");
  let at=open+1;
  const lines=[...members(t,open)].map(({row})=>{
    const docs=notes.get(at)??[];
    at+=row.length;
    const q=shape(row,`pub fn @method<'@borrow>(self,@body:&'@borrow @bodyType<'@life>)->@factoryType<'@borrow,'@life,@generic>{
        @factoryType::@factory(@body,self)
    }`,{...n});
    if(!q||!hasStaticMethod(ts,n.factoryType,q.factory,2))throw SyntaxError("missing by-value factory");
    const f=methods.find(f=>f?.name===q.factory);
    if(!f||f.receiver||f.decl.vis!=="pub"||f.result.join("")!=="Self"||f.params.length!==2||
      !shape(f.params[0].type,"&'@region @module::@bodyType<'@context>",q)||
      !shape(f.params[1].type,"@name<'@context,@formal>",q))throw SyntaxError("unexpected factory inputs");
    return indent([...docs,substitute(`public @method<$@borrow>(@body: @bodyType<$@life>): @factoryType<$@borrow, $@life, @generic> {
    return @factoryType.@factory(@body, this);
}`,q)].join("\n"));
  });
  if(!lines.length)throw SyntaxError("empty consuming impl");
  ctx.provide(s,"imports",[
    'export { Indexed as IndexVec } from "@rc2ts/collections";',
    'export type { '+n.index+', '+n.bodyType+' } from '+JSON.stringify(ctx.relative(owner,"graph"))+';',
    'export type { '+n.analysisType+' } from '+JSON.stringify(ctx.relative(owner,"analysis"))+';',
    'export { '+n.factoryType+' } from '+JSON.stringify(ctx.link(owner))+';',""
  ].join("\n"));
  const code=(template:string)=>substitute(template,n);
  return [
    ...notes.get(0)??[],
    code('import { IndexVec, @index, @bodyType, @analysisType, @factoryType } from ')+JSON.stringify(ctx.relative(s,"imports"))+';',"",
    ...notes.get(first)??[],
    code("export type @alias<@param> = IndexVec<@index, @param>;"),"",
    ...notes.get(record)??[],
    code(`export interface @name<$@life, @generic extends @analysisType<$@life>> {
    @analysis: @generic,
    @entries: @alias<@generic["@domain"]>,
}
`),
    ...notes.get(impl)??[],
    code("export class @name<$@life, @generic extends @analysisType<$@life>> {"),
    ...lines,"}",""
  ].join("\n");
}

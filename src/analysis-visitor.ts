// User-supplied analyses own their domain and dispatch direction. A visitor
// supplies optional hooks with empty defaults. Reject changed bodies rather
// than emitting defaults for a method that now has effects.
import {basename} from "node:path";
import {binding} from "./flow-bindings";
import {top} from "./fragment";
import {signature} from "./lint-handler";
import {preorderView} from "./preorder-view";
import {members,method} from "./receiver-types";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {shape,requireShape,type Capture} from "./record-repetitions";
import {groupEnd} from "./rust";
import {readDirective,type Directives} from "./use";
import {substitute} from "./visitor-walker";

function check(test:unknown,what:string):asserts test{
  if(!test)throw SyntaxError("unverified analysis "+what);
}

function callbacks(t:string[],open:number,n:Capture,notes:Map<string,string[]>){
  const seen=new Set<string>();
  const lines:string[]=[];
  const inputs=new Set<string>();
  for(const decl of members(t,open)){
    const fn=method(decl);
    check(fn&&fn.receiver==="mut"&&!fn.generics.length&&!fn.predicates.length&&!fn.result.length&&fn.body?.length===0&&
      !decl.vis&&!decl.attrs.length&&!seen.has(fn.name)&&decl.row[0]==="fn","default method");
    seen.add(fn.name);
    const args=fn.params.map(({type,name})=>{
      let ty:string;
      if(shape(type,"&@generic::@domain",n))ty=n.generic+'["'+n.domain+'"]';
      else if(type.length===1&&[n.index,"Location"].includes(type[0]))ty=type[0];
      else{
        const q={...n};
        requireShape(type,"&@module::@input<'@life>",q);
        inputs.add(typeName(q.input));
        ty=q.module+"."+q.input+"<$"+q.life+">";
      }
      return typeName(name)+": "+ty;
    });
    lines.push(...notes.get(fn.name)??[],typeName(fn.name)+"("+args.join(", ")+") {}");
  }
  check(seen.size,"methods");
  return {inputs,code:indent(lines.join("\n"))};
}

function contract(ctx:RecordIndex,n:Capture,inputs:Set<string>){
  const s=ctx.scope,key=binding(s,n.index,"struct"),root=key.owner;
  const analysis=binding(s,n.analysisType,"trait"),direction=binding(s,n.directionType,"trait");
  const results=binding(s,n.resultType,"struct"),walk=s.find([n.module,n.path,n.reach]);
  check(walk?.kind==="fn"&&walk.name===n.reach&&walk.owner.parent?.()===root&&
    s.find([n.module,n.index])?.owner===root&&s.find(["Location"])?.owner===root,"MIR inputs");
  const {a,contract,spec}=preorderView(ctx,root,walk.owner,n.reach);
  const code=(line:string)=>substitute(line,n);
  check(a.bodyType===n.bodyType&&a.index===n.index,"block storage");
  n.blocksField=a.blocks;
  signature(root,"pub struct Location { pub block: BasicBlock, pub statement_index: usize, }");
  signature(analysis.owner,code("type @domain: Clone + JoinSemiLattice;"));
  signature(analysis.owner,code("type @direction: @directionType = Forward;"));
  signature(analysis.owner,code("fn @bottom(&self, body: &mir::@bodyType<'tcx>) -> Self::@domain;"));
  signature(results.owner,code("pub struct @resultType<'tcx,A> where A: @analysisType<'tcx>, { pub @analysis:A,pub @entries:EntryStates<A::@domain>, }"));
  signature(results.owner,code("pub type EntryStates<D> = IndexVec<@index,D>;"));
  signature(direction.owner,code(`fn @call<'mir,'tcx,A>(
    analysis:&A,state:&mut A::@domain,block:@index,block_data:&'mir mir::BasicBlockData<'tcx>,
    vis:&mut impl @visitor<'tcx,A>,) where A:@analysisType<'tcx>;`));
  const mir=ctx.provide(root,"traversal",[
    'export * as '+n.path+' from '+JSON.stringify(spec)+';',
    'export type { '+[a.bodyType,a.entry,a.headerType,a.index].join(", ")+' } from '+JSON.stringify(contract)+';',
    ...[...inputs].filter(id=>id!==a.headerType).map(id=>{
      const b=s.find([n.module,id]);
      check(b?.kind==="struct"&&b.name===id&&b.owner.local,"callback type");
      return 'export type { '+id+' } from '+JSON.stringify(ctx.typeImport(s,[n.module,id],true))+';';
    }),""
  ].join("\n"));
  const caller="./"+basename(s.file,".rs");
  const local=ctx.inputs(s,[
    'import type * as '+n.module+' from '+JSON.stringify(mir)+';',
    'import type { '+n.visitor+' } from '+JSON.stringify(caller)+';',
    'import type { Indexed } from "@rc2ts/collections";',
    code(`export type @index = @module.@index;
export interface Location { block: @index; statement_index: number }
interface Domain { clone_from(other: this): void }
export interface @analysisType<$@life> {
    readonly @domain: Domain;
    readonly @direction: @directionType<$@life, this>;
    @bottom(body: @module.@bodyType<$@life>): this["@domain"];
}
export interface @directionType<$@life, @generic extends @analysisType<$@life>> {
    @call(analysis: @generic, state: @generic["@domain"], block: @index,
        data: @module.BasicBlockData<$@life>, vis: @visitor<$@life, @generic>): void;
}
export interface @resultType<$@life, @generic extends @analysisType<$@life>> {
    @analysis: @generic;
    @entries: Pick<Indexed<@index, @generic["@domain"]>, "at">;
}
`)
  ].join("\n"));
  ctx.provide(s,"imports",[
    'export * as '+n.module+' from '+JSON.stringify(mir)+';',
    'export { assert } from "@rc2ts/compat";',
    'export type { '+[n.index,"Location",n.analysisType,n.directionType,n.resultType].join(", ")+' } from '+JSON.stringify(local)+';',""
  ].join("\n"));
}

export function analysisVisitor(tokens:string[],get:()=>RecordIndex){
  if(!tokens.includes("IntoIterator")||!tokens.includes("clone_from")||!tokens.includes("trait"))return;
  const t:string[]=[],notes=new Map<string,string[]>();
  let docs:string[]=[];
  for(let i=0;i<tokens.length;i++){
    const x=tokens[i];
    if(x.startsWith("//")){docs.push(x);continue;}
    if(x==="fn"||x==="trait"){notes.set(tokens[i+1],docs);docs=[];}
    t.push(x);
  }
  const d:Directives={uses:[],modules:[]};
  let i=0;
  while(t[i]==="use")i=readDirective(t,i,d);
  const open=top(t,"{",i);
  const n=shape(t.slice(i,open),`pub fn @name<'@borrow,'@life,@generic>(
    @body:&'@borrow @module::@bodyType<'@life>,@blocks:impl IntoIterator<Item=@index>,
    @results:&@resultType<'@life,@generic>,@vis:&mut impl @visitor<'@life,@generic>,
  ) where @generic:@analysisType<'@life>,`);
  if(!n)return;
  const end=groupEnd(t,open),trait=top(t,"{",end);
  requireShape(t.slice(end,trait),"pub trait @visitor<'@life,@generic> where @generic:@analysisType<'@life>,",n);
  requireShape(t.slice(open+1,end-1),`let mut @state=@results.@analysis.@bottom(@body);
    let @mask=@module::@path::@reach(@body);
    for @block in @blocks {
      assert!(@mask.contains(@block));
      let @data=&@body[@block];
      @state.clone_from(&@results.@entries[@block]);
      @generic::@direction::@call(&@results.@analysis,&mut @state,@block,@data,@vis);
    }`,n);
  const names=d.uses.map(u=>u.local);
  check(names.length===6&&new Set(names).size===names.length&&d.uses.every(u=>!u.vis&&!u.glob&&!u.extern)&&
    [n.module,n.index,"Location",n.analysisType,n.resultType].every(k=>names.includes(k)),"imports");
  n.directionType=names.find(id=>![n.module,n.index,"Location",n.analysisType,n.resultType].includes(id))!;
  const vars=[...names,n.name,n.generic,n.visitor,n.body,n.blocks,n.results,n.vis,n.state,n.mask,n.block,n.data,"direction","assert"];
  check(new Set(vars).size===vars.length&&vars.every(id=>typeName(id)===id),"bindings");
  const {inputs,code}=callbacks(t,trait,n,notes);
  const ctx=get();
  contract(ctx,n,inputs);
  return [
    'import { '+names.join(", ")+', assert } from '+JSON.stringify(ctx.relative(ctx.scope,"imports"))+';',"",
    ...notes.get(n.name)??[],
    substitute(`export function @name<$@borrow, $@life, @generic extends @analysisType<$@life>>(
    @body: @module.@bodyType<$@life>,
    @blocks: Iterable<@index>,
    @results: @resultType<$@life, @generic>,
    @vis: @visitor<$@life, @generic>,
) {
    let @state = @results.@analysis.@bottom(@body);
    let @mask = @module.@path.@reach(@body);
    for (let @block of @blocks) {
        assert(@mask.contains(@block));
        let @data = @body.@blocksField.at(@block);
        @state.clone_from(@results.@entries.at(@block));
        let direction: @directionType<$@life, @generic> = @results.@analysis.@direction;
        direction.@call(@results.@analysis, @state, @block, @data, @vis);
    }
}`,n),"",
    ...notes.get(n.visitor)??[],
    substitute("export class @visitor<$@life, @generic extends @analysisType<$@life>> {",n),code,"}",""
  ].join("\n");
}

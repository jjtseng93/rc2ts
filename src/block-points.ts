// Project the data and operations required by MIR location consumers.
// An admitted terminator must be a Goto. Its edge list is independent of
// monomorphization, and it cannot have an unwind edge.
import {parts} from "./fragment";
import {binding} from "./flow-bindings";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {select} from "./projection";
import {same} from "./query-contract";
import {attributes,type RecordIndex,type RecordScope} from "./record-index";
import {decl} from "./receiver-types";
import {typeName} from "./record-fields";
import {groupEnd,rustTokens} from "./rust";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

function project(ctx:RecordIndex,owner:RecordScope,source:Row,ts:string){
  checkSimilarity(owner.id+" projection",source.join(" "),ts);
  ctx.provide(owner,"points",ts);
}

// Compare match patterns with the actual enum, including tuple, unit and
// struct shapes. Labels come from the match arms, not the discriminants.
function variantNames(syntax:RecordScope,term:RecordScope){
  const row=decl(binding(syntax,"TerminatorKind","enum")).row;
  const cases=parts(row.slice(row.indexOf("{")+1,-1));
  const patterns=new Map<string,string>();
  for(const entry of cases){
    const {end}=attributes(entry),key=typeName(entry[end]),open=entry[end+1];
    need(!patterns.has(key)&&(!open||open==="{"||open==="("),"terminator discriminant");
    patterns.set(key,open==="{"?"{..}":open==="("?"(_)":"");
  }
  const t=term.source().tokens;
  const head=rustTokens("pub const fn name(&self)->&'static str{match self{");
  const start=t.findIndex((v,i)=>v==="pub"&&head.every((w,j)=>w===t[i+j]));
  need(start>=0,"missing terminator labels");
  const open=start+head.length-1,end=groupEnd(t,open);
  const entries:Row=[],tags:Row=[];
  for(const arm of parts(t.slice(open+1,end-1))){
    const key=arm[2],value=arm.at(-1);
    need(patterns.has(key)&&value?.startsWith('"')&&value.endsWith('"')&&
      arm.slice(0,-1).join("")==="TerminatorKind::"+key+patterns.get(key)+"=>","unverified label "+key);
    patterns.delete(key);
    tags.push(key+":"+JSON.stringify(key));
    entries.push("        [TerminatorKind."+key+","+value+"],");
  }
  need(t[end]==="}"&&patterns.size===0,"incomplete terminator labels");
  return {source:t.slice(start,end+1).join(" "),entries:entries.join("\n"),tags:tags.join(",")};
}

function locationData(ctx:RecordIndex,s:RecordScope,inputs:string){
  signature(s,"const OUTERMOST_SOURCE_SCOPE=0;");
  signature(s,"let TerminatorKind::SwitchInt{discr,targets}=&block.terminator.kind else{return None;};");
  signature(s,`pub fn mono_successors(&self,tcx:TyCtxt<'tcx>,instance:Instance<'tcx>)->Successors<'_>{
    if let Some((bits,targets))=Body::try_const_mono_switchint(tcx,instance,self){
      targets.successors_for_value(bits)
    }else{self.terminator.successors()}
  }`);
  const source=select(s.source().tokens,
    "use rustc_data_structures::graph::dominators::Dominators;",
    "use thin_vec::ThinVec;",
    "pub use statement::*;",
    "pub use terminator::*;",
    "pub struct SourceInfo {pub span:Span,pub scope:SourceScope,}",
    "impl SourceInfo{",
    "pub fn outermost(span:Span)->Self{SourceInfo{span,scope:OUTERMOST_SOURCE_SCOPE}}}",
    "pub struct BasicBlock{const START_BLOCK=0;}",
    "impl BasicBlock{",
    "pub fn start_location(self)->Location{Location{block:self,statement_index:0}}}",
    "pub struct BasicBlockData<'tcx>{pub statements:ThinVec<Statement<'tcx>>,pub after_last_stmt_debuginfos:StmtDebugInfos<'tcx>,pub terminator:Terminator<'tcx>,pub is_cleanup:bool,}",
    "impl<'tcx> BasicBlockData<'tcx>{",
    "pub fn new(terminator:Terminator<'tcx>,is_cleanup:bool)->BasicBlockData<'tcx>{BasicBlockData::new_stmts(ThinVec::new(),terminator,is_cleanup)}",
    "pub fn new_stmts(statements:ThinVec<Statement<'tcx>>,terminator:Terminator<'tcx>,is_cleanup:bool,)->BasicBlockData<'tcx>{BasicBlockData{statements,after_last_stmt_debuginfos:StmtDebugInfos::default(),terminator,is_cleanup,}}",
    "pub fn mono_successors(&self,tcx:TyCtxt<'tcx>,instance:Instance<'tcx>)->Successors<'_>{",
    "self.terminator.successors()",
    "pub struct Location{pub block:BasicBlock,pub statement_index:usize,}",
    "impl Location{",
    "pub const START:Location=Location{block:START_BLOCK,statement_index:0};",
    "pub fn successor_within_block(&self)->Location{Location{block:self.block,statement_index:self.statement_index+1}}",
    "pub fn dominates(&self,other:Location,dominators:&Dominators<BasicBlock>)->bool{if self.block==other.block{self.statement_index<=other.statement_index}else{dominators.dominates(self.block,other.block)}}",
    "pub fn strictly_dominates(&self,other:Location,dominators:&Dominators<BasicBlock>)->bool{self!=&other&&self.dominates(other,dominators)}\n}");
  project(ctx,s,source,`import { Span, SourceScope, OUTERMOST_SOURCE_SCOPE, ThinVec, Statement, StmtDebugInfos, Terminator, bool, BasicBlock, START_BLOCK, TyCtxt, Instance, Successors, usize, Dominators } from "${inputs}";

export interface SourceInfo {
    span:Span,
    scope:SourceScope,
}
export const SourceInfo = {
    outermost(span:Span):SourceInfo {
        return {span,scope:OUTERMOST_SOURCE_SCOPE}
    }
}

export function start_location(self:BasicBlock):Location{
    return new Location(self,0)
}

export interface BasicBlockData<tcx> {
    statements:ThinVec<Statement<tcx>>,
    after_last_stmt_debuginfos:StmtDebugInfos<tcx>,
    terminator:Terminator<tcx>,
    is_cleanup:bool,
}
export class BasicBlockData<tcx>{
    public static new<tcx>(terminator:Terminator<tcx>,is_cleanup:bool):BasicBlockData<tcx>{
        return BasicBlockData.new_stmts(ThinVec.new(),terminator,is_cleanup)
    }
    public static new_stmts<tcx>(
        statements:ThinVec<Statement<tcx>>,
        terminator:Terminator<tcx>,
        is_cleanup:bool
    ):BasicBlockData<tcx>{
        return Object.assign(new BasicBlockData<tcx>(),{statements,after_last_stmt_debuginfos:StmtDebugInfos.default(),terminator,is_cleanup})
    }
    public mono_successors(tcx:TyCtxt<tcx>,instance:Instance<tcx>):Successors{
        return this.terminator.successors()
    }
}

export class Location {
    constructor(public block:BasicBlock,public statement_index:usize){}
    public static get START():Location{return new Location(START_BLOCK,0)}
    public successor_within_block():Location{
        const self=this;
        return new Location(self.block,self.statement_index+1)
    }
    public dominates(other:Location,dominators:Dominators<BasicBlock>):bool{
        const self=this;
        if(self.block===other.block){
            return self.statement_index<=other.statement_index
        }else{
            return dominators.dominates(self.block,other.block)
        }
    }
    public strictly_dominates(other:Location,dominators:Dominators<BasicBlock>):bool{
        const self=this;
        return (self.block!==other.block||self.statement_index!==other.statement_index)&&self.dominates(other,dominators)
    }
}
`);
}

function statementData(ctx:RecordIndex,s:RecordScope,inputs:string){
  need(s.source().items.get("StmtDebugInfos")?.attrs.some(a=>a[0]==="derive"&&a.includes("Default")),"debug information default");
  signature(s,"pub struct StmtDebugInfos<'tcx>(Option<ThinVec<StmtDebugInfo<'tcx>>>);");
  const source=select(s.source().tokens,
    "use super::*;",
    "pub struct Statement<'tcx>{pub source_info:SourceInfo,pub kind:StatementKind<'tcx>,pub debuginfos:StmtDebugInfos<'tcx>,}",
    "impl<'tcx> Statement<'tcx>{",
    "pub fn new(source_info:SourceInfo,kind:StatementKind<'tcx>)->Self{Statement{source_info,kind,debuginfos:StmtDebugInfos::default()}}\n}");
  project(ctx,s,source,`import { SourceInfo, StatementKind, StmtDebugInfos } from "${inputs}";
export interface Statement<tcx> {
    source_info:SourceInfo,
    kind:StatementKind<tcx>,
    debuginfos:StmtDebugInfos<tcx>,
}
export const Statement={
    new<tcx>(source_info:SourceInfo,kind:StatementKind<tcx>):Statement<tcx>{
        return {source_info,kind,debuginfos:StmtDebugInfos.default()}
    }
}
`);
}

function terminatorData(ctx:RecordIndex,syntax:RecordScope,term:RecordScope,inputs:string){
  signature(syntax,"Goto{target:BasicBlock,loop_hint_attrs:ThinVec<UnrollAttr>},");
  const names=variantNames(syntax,term);
  // One arm in the original match is shared by several kinds. Check the
  // complete alternation before selecting the Goto portion of that arm.
  signature(term,`Goto{target:ref t,..}
    |Call{target:None,unwind:UnwindAction::Cleanup(ref t),..}
    |Call{target:Some(ref t),unwind:_,..}
    |Yield{resume:ref t,drop:None,..}
    |Drop{target:ref t,unwind:_,..}
    |Assert{target:ref t,unwind:_,..}
    |FalseUnwind{real_target:ref t,unwind:_}=>{mk_successors(slice::from_ref(t),None,None)}`);
  for(const header of ["unwind(&self)->Option<&UnwindAction>","unwind_mut(&mut self)->Option<&mut UnwindAction>"])
    signature(term,`pub fn ${header}{match *self{
      TerminatorKind::Goto{..}|TerminatorKind::UnwindResume|TerminatorKind::UnwindTerminate(_)
      |TerminatorKind::Return|TerminatorKind::TailCall{..}|TerminatorKind::Unreachable|TerminatorKind::CoroutineDrop
      |TerminatorKind::Yield{..}|TerminatorKind::SwitchInt{..}|TerminatorKind::FalseEdge{..}=>None,`);
  const source=select(term.source().tokens,
    "use std::slice;",
    "use thin_vec::ThinVec;",
    "use super::*;",
    "pub struct Terminator<'tcx>{pub source_info:SourceInfo,pub kind:TerminatorKind<'tcx>,}",
    "impl<'tcx> Terminator<'tcx>{",
    "pub fn successors(&self)->Successors<'_>{self.kind.successors()}",
    "pub fn identical_successor(&self)->Option<BasicBlock>{\n    let mut successors=self.successors();\n    let first_succ=successors.next()?;\n    if successors.all(|succ|first_succ==succ){Some(first_succ)}else{None}\n}",
    "pub fn successors_mut<'a>(&'a mut self,f:impl FnMut(&'a mut BasicBlock)){self.kind.successors_mut(f)}",
    "pub fn unwind(&self)->Option<&UnwindAction>{self.kind.unwind()}",
    "pub fn unwind_mut(&mut self)->Option<&mut UnwindAction>{self.kind.unwind_mut()}\n}",
    "impl<'tcx> TerminatorKind<'tcx>{",
    names.source,
    "pub fn goto(target:BasicBlock)->TerminatorKind<'tcx>{TerminatorKind::Goto{target,loop_hint_attrs:ThinVec::new()}}\n}",
    "pub use helper::*;",
    "mod helper{",
    "use super::*;",
    "pub type Successors<'a>=impl DoubleEndedIterator<Item=BasicBlock>+'a;",
    "fn mk_successors(slice:&[BasicBlock],option1:Option<BasicBlock>,option2:Option<BasicBlock>,)->Successors<'_>{\n   slice.iter().copied().chain(option1.into_iter().chain(option2))\n}",
    "impl<'tcx> TerminatorKind<'tcx>{",
    "pub fn successors(&self)->Successors<'_>{use self::TerminatorKind::*;match *self{",
    "Goto{target:ref t,..}",
    "mk_successors(slice::from_ref(t),None,None)",
    "pub fn successors_mut<'a>(&'a mut self,mut f:impl FnMut(&'a mut BasicBlock)){",
    "use self::TerminatorKind::*;",
    "match self{",
    "Goto{target,..}=>{f(target);}",
    "impl<'tcx> TerminatorKind<'tcx>{",
    "pub fn unwind(&self)->Option<&UnwindAction>{\n match *self{TerminatorKind::Goto{..}",
    "=>None,",
    "pub fn unwind_mut(&mut self)->Option<&mut UnwindAction>{\n match *self{TerminatorKind::Goto{..}",
    "=>None,",
    "pub fn as_goto(&self)->Option<BasicBlock>{\n match self{TerminatorKind::Goto{target,loop_hint_attrs:_}=>Some(*target),_=>None,}}\n}");
  project(ctx,term,source,`import { ThinVec, SourceInfo, DoubleEndedIterator, BasicBlock, Goto, Some, None, slice, Tags, match, FnMut, Option, UnwindAction } from "${inputs}";
export interface Terminator<tcx>{
    source_info:SourceInfo,
    kind:TerminatorKind<tcx>,
}
export class Terminator<tcx>{
    public successors():Successors{return this.kind.successors()}
    public identical_successor():Option<BasicBlock>{
        let successors=this.successors();
        let first_succ=successors.next();
        if(!successors.any(succ=>first_succ!==succ)){return first_succ}else{return None}
    }
    public successors_mut(f:FnMut<BasicBlock>){this.kind.successors_mut(f)}
    public unwind():Option<UnwindAction>{return this.kind.unwind()}
    public unwind_mut():Option<UnwindAction>{return this.kind.unwind_mut()}
}
export const TerminatorKind={
    Goto:Tags.Goto,
    name:match(Tags,TerminatorKind=>[
${names.entries}
    ]),
    goto<tcx>(target:BasicBlock):TerminatorKind<tcx>{
        return new Kind({target,loop_hint_attrs:ThinVec.new()})
    }
};
export type Successors=DoubleEndedIterator<BasicBlock>;
function mk_successors(slice:slice.Slice<BasicBlock>,option1:Option<BasicBlock>,option2:Option<BasicBlock>):Successors{
    return slice.iter().copied().chain(Option.into_iter(option1).chain(option2))
}
export type TerminatorKind<tcx>=Kind;
class Kind extends Goto{
    public successors():Successors{
        let {target:t}=this;
        return mk_successors(slice.from_ref(t),None,None)
    }
    public successors_mut(f:FnMut<BasicBlock>){
        let {target}=this;
        this.target=f(target);
    }
    public unwind():Option<UnwindAction>{
        switch(this.tag){case TerminatorKind.Goto:return None}
    }
    public unwind_mut():Option<UnwindAction>{
        switch(this.tag){case TerminatorKind.Goto:return None}
    }
    public as_goto():Option<BasicBlock>{
        switch(this.tag){case TerminatorKind.Goto:{let {target}=this;return Some(target)} default:return None}
    }
}
`);
  return names.tags;
}

export function pointInputs(ctx:RecordIndex){
  const s=ctx.scope,mir=binding(s,"BasicBlock","struct").owner;
  const blocks=binding(s,"BasicBlocks","struct").owner,stmt=binding(s,"Statement","struct").owner;
  const term=binding(s,"Terminator","struct").owner,syntax=binding(s,"TerminatorKind","enum").owner;
  const index=binding(s,"BasicBlock","struct");
  need(s.parent?.()===mir&&mir.child("basic_blocks")===blocks&&mir.child("statement")===stmt&&
    mir.child("terminator")===term&&mir.child("syntax")===syntax,"location provider scopes");
  need(index.indexType&&index.indexMax&&binding(s,"IndexVec","struct").owner.id==="rustc_index::vec",
    "block index representation");
  for(const name of ["BasicBlocks","BasicBlock","BasicBlockData","TerminatorKind","Terminator","StatementKind","Statement","SourceInfo","Location"])
    same(mir,name,binding(s,name));
  same(s,"rustc_index::IndexVec",binding(s,"IndexVec","struct"));
  same(s,"rustc_span::DUMMY_SP",binding(s,"DUMMY_SP","const"));
  signature(binding(s,"DUMMY_SP").owner,"pub const DUMMY_SP:Span=InlineCtxt::try_new_span(0,0,0).unwrap();");
  signature(syntax,"Nop,");
  const source=ctx.load(blocks);
  need(source?.includes("export class BasicBlocks<")&&source.includes("public dominators()")&&
    source.includes("public invalidate_cfg_cache()"),"complete block graph required");
  const inputs=ctx.relative(s,"inputs"),graph=ctx.relative(blocks,"graph");
  locationData(ctx,mir,inputs);
  statementData(ctx,stmt,inputs);
  const tags=terminatorData(ctx,syntax,term,inputs);
  const location=ctx.relative(mir,"points"),statement=ctx.relative(stmt,"points"),terminator=ctx.relative(term,"points");
  const dom=binding(mir,"Dominators","struct").owner,walk=mir.child("traversal");
  need(walk&&ctx.load(dom)&&ctx.load(walk),"matching graph dependencies");
  const names=ctx.link(dom,"@/"+dom.id.replaceAll("::","/"));
  ctx.provide(s,"inputs",`import {newtype_index,point_slice} from "@rc2ts/collections";
import type {BasicBlock} from "${graph}";
export type {SourceInfo} from "${location}";
export {type BasicBlock,START_BLOCK} from "${graph}";
export {type Statement} from "${statement}";
export {type Terminator,type Successors} from "${terminator}";
export {Iterator as DoubleEndedIterator,assert,usize,Some,None,point_slice as slice} from "@rc2ts/collections";
export type Option<T>=point_slice.Option<T>;
export const Option=point_slice.Option;
export type {Span} from "@rc2ts/token-compat";
export type {Dominators} from "${names}";
export type {TyCtxt,Instance} from "${walk.id.replaceAll("::","/")}/@imports";
export type bool=boolean;
export type SourceScope=number;
export const OUTERMOST_SOURCE_SCOPE=0;
export type StmtDebugInfos<T>=null;
export const StmtDebugInfos={default():null{return null;}};
export type StatementKind<T>=typeof StatementKind.Nop;
export const StatementKind={Nop:{tag:"Nop"}} as const;
export type ThinVec<T>=T[];
export const ThinVec={new<T>():T[]{return [];}};
export const block=newtype_index<BasicBlock>(${index.indexMax});
export type FnMut<T>=(value:T)=>T;
export type UnwindAction=object;
export const Tags={${tags}} as const;
export class Goto {
    readonly tag=Tags.Goto;
    target:BasicBlock;
    loop_hint_attrs:ThinVec<unknown>;
    constructor(v:{target:BasicBlock;loop_hint_attrs:ThinVec<unknown>}){
        this.target=v.target;
        this.loop_hint_attrs=v.loop_hint_attrs;
    }
}

export function match(tags:typeof Tags,arms:(v:typeof Tags)=>[string,string][]){
    const table=new Map(arms(tags));
    return (self:{tag:keyof typeof Tags})=>table.get(self.tag)??invalid();
}
function invalid():never{throw Error("unknown terminator kind");}
`);
  return {graph,location,statement,terminator,inputs,blocks:ctx.relative(blocks)};
}

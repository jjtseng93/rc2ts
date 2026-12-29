import {select} from "./projection";
import {find,same} from "./query-contract";
import {signature} from "./lint-handler";
import {markerStatement} from "./point-inputs";
import {need} from "./traversal-model";
import {verifyEvent} from "./linked-schema";
import type {Directives} from "./use";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";

export function controlInputs(ctx:RecordIndex,d:Directives,assertions:boolean,events:Row[]){
  const s=ctx.scope;
  const names=new Set(["Either","UnrollAttr","ThinVec","IndexVec","TyCtxt","CFG","CFGBlock","UnterminatedBlockData","debug"]);
  let glob=false;
  for(const u of d.uses){
    const path=u.path.join("::");
    need(!u.vis&&!u.extern,"block input import");
    if(u.glob){need(!glob&&path==="rustc_middle::mir","IR input");glob=true;continue;}
    need(names.delete(u.local)&&u.path.at(-1)===u.local,"block binding");
    if(u.local==="debug"){need(path==="tracing::debug","debug import");continue;}
    if(u.local==="Either"||u.local==="ThinVec"){
      const b=s.find(u.path);
      need(b?.kind==="enum"&&b.owner.registry?.startsWith("either-")&&u.local==="Either"||
          b?.kind==="struct"&&b.owner.registry?.startsWith("thin-vec-")&&u.local==="ThinVec","invalid collection "+u.local);
      if(u.local==="Either"){
        const pkg=b.owner.packageTokens?.();need(pkg,"Either source");
        select(pkg,"pub enum Either<L,R>{Left(L),Right(R),}");
        for(const sig of ["fn left(self)->Option<L>","fn right(self)->Option<R>","fn as_ref(&self)->Either<&L,&R>",
          "fn as_mut(&mut self)->Either<&mut L,&mut R>","fn is_right(&self)->bool"])select(pkg,"pub "+sig);
      }
    }else same(s,path,find(s,u.local));
  }
  need(!names.size&&!d.modules.length&&glob&&s.prelude("Box")&&s.prelude("debug_assert"),"CFG bindings");
  for(const args of events)verifyEvent(s,"debug",args);
  const b=find(s,"CFG").owner;
  for(const name of ["Either","ThinVec"]){
    const input=s.find([name]);need(input,"storage input");same(b,name,input);
  }
  signature(b,"struct CFG<'tcx>{basic_blocks:IndexVec<BasicBlock,CFGBlock<'tcx>>,}");
  signature(b,"pub(crate) type CFGBlock<'tcx>=Either<BasicBlockData<'tcx>,UnterminatedBlockData<'tcx>>;");
  signature(b,"struct UnterminatedBlockData<'tcx>{statements:ThinVec<Statement<'tcx>>,is_cleanup:bool,}");
  signature(b,"fn new(statements:ThinVec<Statement<'tcx>>,is_cleanup:bool)->Self{UnterminatedBlockData{statements,is_cleanup}}");
  for(const k of ["IndexVec","BasicBlock","Statement","CFGBlock","UnterminatedBlockData","BasicBlockData"])same(b,k,find(s,k));
  const attr=find(s,"UnrollAttr"),syntax=find(s,"TerminatorKind").owner,stmt=find(s,"Statement").owner;
  same(syntax,"UnrollAttr",attr);
  signature(attr.owner,"pub enum UnrollAttr{Hint,Full,Never,Count(u32),}");
  signature(syntax,"FalseEdge{real_target:BasicBlock,imaginary_target:BasicBlock,},");
  signature(syntax,"TailCall{func:Operand<'tcx>,args:Box<[Spanned<Operand<'tcx>>]>,fn_span:Span,},");
  signature(syntax,"Goto{target:BasicBlock,loop_hint_attrs:ThinVec<UnrollAttr>},");
  signature(syntax,"Constant(Box<ConstOperand<'tcx>>),");
  signature(syntax,"Use(Operand<'tcx>,WithRetag),");
  signature(stmt,"pub fn zero_sized_constant(ty:Ty<'tcx>,span:Span)->Self{let const_=Const::Val(ConstValue::ZeroSized,ty);Operand::Constant(Box::new(ConstOperand{span,user_ty:None,const_}))}");
  signature(find(s,"BasicBlockData").owner,`pub fn new_stmts(statements:ThinVec<Statement<'tcx>>,terminator:Terminator<'tcx>,is_cleanup:bool,)->BasicBlockData<'tcx>{
    BasicBlockData{statements,after_last_stmt_debuginfos:StmtDebugInfos::default(),terminator,is_cleanup,}}`);
  const coverage=find(s,"rustc_middle::mir::coverage::CoverageKind").owner;
  need(ctx.load(coverage)?.includes("PointKind"),"missing coverage tags");
  markerStatement(ctx,stmt,coverage);
  ctx.provide(s,"api",`import type {SourceInfo,TerminatorKind as Kind,Place,Rvalue,ConstOperand} from "@rc2ts/mir";
import {Either,ThinVec,Constant} from "@rc2ts/mir";
export {Either,ThinVec,FinalVec,BlockVec as IndexVec,Rvalue,WithRetag,type Place,type SourceInfo,type ConstOperand} from "@rc2ts/mir";
import type {UnrollAttr} from "${ctx.relative(attr.owner,"AttributeKind")}";
export type {UnrollAttr} from "${ctx.relative(attr.owner,"AttributeKind")}";
import type {Statement} from "${ctx.relative(stmt,"marker")}";
export {Statement} from "${ctx.relative(stmt,"marker")}";
import {StmtDebugInfos,type FakeReadCause} from "${ctx.relative(stmt,"cov")}";
export type {FakeReadCause} from "${ctx.relative(stmt,"cov")}";
export type BasicBlock=number;
export type TyCtxt<T>={types:{unit:"()"}};
export const Operand={
    Constant<T>(data:ConstOperand<T>){return new Constant(data);},
    zero_sized_constant<T>(ty:"()",span:SourceInfo["span"]){return new Constant<T>({span,user_ty:null,const_:{ty,value:null}});}
};
export const StatementKind={
    Assign<T>(data:[Place<T>,Rvalue<T>]){return {tag:"Assign",Assign:data} as const;},
    FakeRead<T>(data:[FakeReadCause,Place<T>]){return {tag:"FakeRead",FakeRead:data} as const;},
    PlaceMention<T>(data:Place<T>){return {tag:"PlaceMention",PlaceMention:data} as const;}
};
type Jump={target:BasicBlock,loop_hint_attrs:ThinVec<UnrollAttr>};
type FalseEdge={real_target:BasicBlock,imaginary_target:BasicBlock};
export type TerminatorKind<T, Tail=never>=Tail|({tag:"FalseEdge"}&FalseEdge)|Exclude<Kind<T>,{tag:"Goto"}>|({tag:"Goto"}&Jump);
export const TerminatorKind={
    Goto({target,loop_hint_attrs}:Jump){return {tag:"Goto",target,loop_hint_attrs,real_target:undefined,imaginary_target:undefined} as const;},
    FalseEdge({real_target,imaginary_target}:FalseEdge){return {tag:"FalseEdge",target:undefined,loop_hint_attrs:undefined,real_target,imaginary_target} as const;}
};
export interface Terminator<T, Tail>{source_info:SourceInfo,kind:TerminatorKind<T, Tail>}
export interface UnterminatedBlockData<T>{statements:ThinVec<Statement<T>>,is_cleanup:boolean}
export const UnterminatedBlockData={
    new<T>(statements:ThinVec<Statement<T>>,is_cleanup:boolean){return {statements,is_cleanup};},
};
export interface BasicBlockData<T, Tail> extends UnterminatedBlockData<T>{after_last_stmt_debuginfos:StmtDebugInfos<T>,terminator:Terminator<T, Tail>}
export const BasicBlockData={
    new_stmts<T,Tail>(statements:ThinVec<Statement<T>>,terminator:Terminator<T, Tail>,is_cleanup:boolean):BasicBlockData<T, Tail>{
        return {statements,after_last_stmt_debuginfos:StmtDebugInfos.default(),terminator,is_cleanup};
    },
};
export type CFGBlock<T, Tail>=Either<BasicBlockData<T, Tail>,UnterminatedBlockData<T>>;
export const debug_assertions=${assertions};
export function debug_assert(ok:boolean,fmt:string,block:number,bb:unknown){
    if(!ok){const [head,sep,tail]=fmt.split("{:?}");throw Error(head+String(block)+sep+JSON.stringify(bb)+tail);}
}
`);
  return ctx.relative(s,"api");
}

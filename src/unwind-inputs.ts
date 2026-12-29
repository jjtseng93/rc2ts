import {publishPortions} from "./collection-graph";
import {compactGraph} from "./graph-compact";
import {unitPass} from "./index-pass";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {find,same,inputMethod} from "./query-contract";
import type {RecordIndex} from "./record-index";
import {groupEnd} from "./rust";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {unwindPolicy} from "./unwind-policy";
import type {Directives} from "./use";
import {indexedPolicy} from "./visitor-policy";
import {enumChoices} from "./walk-types";

function graph(ctx:RecordIndex,tokens:Row,remove:string){
  // The sole derive on a fieldless unit was checked by the method parser.
  const i=tokens.indexOf("#");
  const pass=unitPass(tokens.toSpliced(i,groupEnd(tokens,i+1)-i),()=>ctx);
  need(pass,"MIR unit pass");
  const {a,impl}=pass;
  Object.assign(a,{field:"basic_blocks",header:"terminator",kind:"kind",items:"statements"});
  const p=indexedPolicy(ctx,impl,a);
  const compact=find(ctx.scope,"super::simplify::"+remove);
  need(compact.kind==="fn"&&compact.name===remove&&compact.owner.parent?.()===ctx.scope.parent?.(),"graph cleanup");
  const helper=compactGraph(ctx,compact,p,a);
  const {tags,graph,model,tagSpec}=p;
  checkSimilarity(tags.root.owner.id+"::"+a.choices,tags.source,tags.ts);
  ctx.provide(tags.root.owner,"variants."+a.choices,tags.ts,tagSpec);
  publishPortions(ctx,[...graph.portions,...model.portions]);
  return {...helper,tagSpec};
}

export function unwindInputs(ctx:RecordIndex,tokens:Row,d:Directives,remove:string){
  const s=ctx.scope,names=new Set(["rustc_abi::ExternAbi","rustc_ast::InlineAsmOptions","rustc_middle::mir",
    "rustc_middle::ty","rustc_middle::ty::TyCtxt","rustc_middle::ty::layout","rustc_span::span_bug","rustc_span::sym",
    "rustc_target::spec::PanicStrategy","crate::PassPolicy"]);
  for(const u of d.uses){
    const path=u.path.join("::");
    need(!u.vis&&!u.extern&&u.glob===(path==="rustc_middle::mir")&&names.delete(path)&&
      (u.glob||u.local===u.path.at(-1)),"unwind import "+path);
  }
  need(!names.size&&!d.modules.length&&["Some","None","matches"].every(x=>s.prelude(x)),"pass imports");
  const mir=find(s,"Body").owner,ty=find(s,"TyCtxt").owner;
  const queries=ty.parent?.()?.parent?.()?.child("queries");
  signature(queries,"query type_of(key:DefId)->ty::EarlyBinder<'tcx,Ty<'tcx>>");
  signature(queries,"query asm_target_features(def_id:DefId)->&'tcx FxIndexSet<Symbol>");
  signature(queries,"query codegen_fn_attrs(def_id:DefId)->&'tcx CodegenFnAttrs");
  signature(find(ty,"Session").owner,"pub fn panic_strategy(&self)->PanicStrategy");
  signature(find(s,"rustc_hir::def::DefKind").owner,"pub fn is_fn_like(self)->bool");
  signature(ty.parent?.()?.child("sty"),"pub fn fn_sig_abi(self,tcx:TyCtxt<'tcx>)->ExternAbi");
  signature(mir,"pub fn def_id(&self)->DefId");
  signature(mir,"pub local_decls:IndexVec<Local,LocalDecl<'tcx>>,");
  signature(mir.child("basic_blocks"),"pub fn as_mut(&mut self)->&mut IndexVec<BasicBlock,BasicBlockData<'tcx>>{self.invalidate_cfg_cache();&mut self.basic_blocks}");
  signature(mir.child("statement"),"pub fn ty<D>(&self,local_decls:&D,tcx:TyCtxt<'tcx>)->Ty<'tcx>");
  for(const k of ["Terminator","TerminatorKind","UnwindAction","UnwindTerminateReason","TyCtxt"])
    same(mir,k,find(s,k));
  const term=find(s,"Terminator").owner;
  inputMethod(ctx,term,"impl<'tcx> Terminator<'tcx>","fn unwind(&self)->Option<&UnwindAction>");
  inputMethod(ctx,term,"impl<'tcx> Terminator<'tcx>","fn unwind_mut(&mut self)->Option<&mut UnwindAction>");
  const syntax=find(s,"TerminatorKind");
  signature(syntax.owner,"pub enum UnwindAction{Continue,Unreachable,Terminate(UnwindTerminateReason),Cleanup(BasicBlock),}");
  const arms=enumChoices(syntax);
  for(const key of ["Call","Drop","Assert","FalseUnwind","InlineAsm"])
    need(arms.get(key)?.fields?.get("unwind")?.type.join("")==="UnwindAction","unwind field "+key);
  const asm=find(s,"InlineAsmOptions");
  signature(asm.owner,"pub struct InlineAsmOptions(u16);");
  signature(asm.owner,"const MAY_UNWIND=1<<8;");
  const bug=s.macro(["span_bug"])?.owner;
  signature(bug,`pub macro span_bug($span:expr,$($arg:tt)+){
    $crate::macros::bug_impl(Some($span),std::format_args!($($arg)+),Location::caller())}`);
  signature(bug?.parent?.()?.child("symbol"),'exception_handling:"exception-handling",');
  const policy=unwindPolicy(ctx),g=graph(ctx,tokens,remove);
  ctx.provide(s,"api",`import * as layout from "${policy.spec}";
import {ExternAbi as Abi,type TyCtxt as Policy,type DefId} from "${policy.api}";
import {TerminatorKind,UnwindTerminateReason,type UnwindAction as Action} from "${g.tagSpec}";
import type {Body as Graph,BasicBlockData} from "${g.api}";
import type {TyCtxt as Base} from "./@pass_manager";
export {PanicStrategy} from "${policy.api}";
export {None,Some} from "@rc2ts/compat";
export * as simplify from "${g.spec}";
export {layout,TerminatorKind,UnwindTerminateReason};
function unit(tag:"Rust"|"RustCall"){
    for(const value of Abi.ALL_VARIANTS)if(value.row[0]===tag)return value;
    throw Error("unknown ABI "+tag);
}
export const ExternAbi={Rust:unit("Rust"),RustCall:unit("RustCall")};
export const InlineAsmOptions={MAY_UNWIND:1<<8};
export const sym={exception_handling:"exception-handling"};
export const ty={FnDef:"FnDef",FnPtr:"FnPtr",Closure:"Closure",CoroutineClosure:"CoroutineClosure",Coroutine:"Coroutine",Error:"Error"} as const;
interface Debug{debug():string}
export function span_bug(span:bigint,fmt:string,detail:string):never{
    throw new Error(fmt.replace("{:?}",()=>detail),{cause:span});
}
type Kind={tag:"FnDef";def_id:DefId}|{tag:"Closure"|"FnPtr"|"CoroutineClosure"|"Coroutine"|"Error"|"Other"};
export interface Ty<T> extends Debug{
    kind():Kind;
    fn_sig_abi(tcx:TyCtxt<T>):Abi;
}
export type TyCtxt<T>={
    sess:{target:{is_like_wasm:boolean}};
    def_kind(id:DefId):{is_fn_like():boolean};
    type_of(id:DefId):{skip_binder():Ty<T>};
    asm_target_features(id:DefId):{contains(name:string):boolean};
}&Policy&Base<T>;
export const UnwindAction={
    Continue:"Continue",
    Unreachable:{tag:"Unreachable"},
    Terminate(data:UnwindTerminateReason):Action{return {tag:"Terminate",data};}
} as const;
type Input<T>=TerminatorKind<T>;
type LocalDecls=object;
type Call<T>=Extract<Input<T>,{tag:"Call"}>&{func:{ty(decls:LocalDecls,tcx:TyCtxt<T>):Ty<T>}};
type Asm<T>=Extract<Input<T>,{tag:"InlineAsm"}>&{options:{contains(flag:number):boolean}};
export type Edge<T>=Exclude<Input<T>,{tag:"Call"|"InlineAsm"}>|Call<T>|Asm<T>;
interface Terminator<T> extends Debug{
    kind:Edge<T>;
    source_info:{span:bigint};
    unwind():{is_some():boolean;value:Action|null};
    unwind_mut():{unwrap():{value:Action}};
}
type Block<T>={terminator:Terminator<T>}&BasicBlockData<T>;
export type Body<T>={
    span:bigint;
    source:{def_id():DefId};
    local_decls:LocalDecls;
    basic_blocks:{as_mut():Block<T>[]};
}&Graph<T>;
`);
  return ctx.relative(s,"api");
}

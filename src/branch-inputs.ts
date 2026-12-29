import {definition} from "./expansion-bridge";
import {traceOperation} from "./flow-bindings";
import {signature} from "./lint-handler";
import {find,same,inputMethod} from "./query-contract";
import type {RecordIndex} from "./record-index";
import {sharedMir} from "./patch-env";
import {need} from "./traversal-model";
import type {Directives} from "./use";

export function branchInputs(ctx:RecordIndex,d:Directives,label:string){
  const s=ctx.scope;
  const names=new Set(["rustc_middle::mir","rustc_middle::ty::TyCtxt","crate::PassPolicy","tracing::trace"]);
  const patch=find(s,"MirPatch").owner;
  names.add(patch.id.replace(/^[^:]+/,"crate")+"::MirPatch");
  for(const u of d.uses){
    const path=u.path.join("::");
    need(!u.vis&&!u.extern&&u.glob===(path==="rustc_middle::mir")&&names.delete(path)&&
      (u.glob||u.local===u.path.at(-1)),"branch pass use "+path);
  }
  need(!names.size&&!d.modules.length&&["Option","Some","None"].every(t=>s.prelude(t)),"pass imports");
  traceOperation(s,"trace",[label,",","body",".","source"]);
  const root=s.parent?.();
  need(root&&patch.parent?.()===root&&ctx.load(patch)?.includes("export class MirPatch<"),"missing patch queue");
  const pass=find(s,"crate::MirPass").owner;
  same(root,"PassPolicy",find(s,"PassPolicy"));
  signature(pass,"fn run_pass(&self,tcx:TyCtxt<'tcx>,body:&mut Body<'tcx>);");
  signature(pass,"fn policy(&self,ctx:&PassCtx<'_>)->PassPolicy;");
  signature(pass,"pub(crate) fn optional(enabled_by_default:bool)->Self{Self::Optional{enabled_by_default}}");
  const mir=definition(s,"Body","struct","rustc_middle::mir");
  same(mir,"TyCtxt",find(s,"TyCtxt"));
  inputMethod(ctx,mir,"impl<'tcx> Body<'tcx>","fn typing_env(&self,tcx:TyCtxt<'tcx>)->TypingEnv<'tcx>");
  for(const kind of ["Operand","NonDivergingIntrinsic","TerminatorKind","StatementKind","Rvalue"])same(s,kind,find(patch,kind));
  const syntax=find(s,"Place").owner;
  signature(syntax,"pub struct Place<'tcx>{pub local:Local,pub projection:&'tcx List<PlaceElem<'tcx>>,}");
  need(syntax.source().items.get("Place")?.attrs.some(a=>a[0]==="derive"&&a.includes("PartialEq")),"place equality");
  const list=find(syntax,"List").owner;
  signature(list,"pub type List<T>=RawList<(),T>;");
  signature(list,"fn eq(&self,other:&RawList<H,T>)->bool{ptr::eq(self,other)}");
  const constants=find(s,"Const").owner;
  inputMethod(ctx,constants,"impl<'tcx> Const<'tcx>","fn try_eval_bool(self,tcx:TyCtxt<'tcx>,typing_env:ty::TypingEnv<'tcx>)->Option<bool>");
  inputMethod(ctx,constants,"impl<'tcx> Const<'tcx>","fn try_eval_bits(&self,tcx:TyCtxt<'tcx>,typing_env:ty::TypingEnv<'tcx>,)->Option<u128>");
  const term=find(s,"Terminator").owner;
  inputMethod(ctx,term,"impl SwitchTargets","fn target_for_value(&self,value:u128)->BasicBlock");
  signature(term,"pub fn goto(target:BasicBlock)->TerminatorKind<'tcx>{TerminatorKind::Goto{target,loop_hint_attrs:ThinVec::new()}}");
  const data=sharedMir(ctx);
  const ty=ctx.typeImport(s,["rustc_middle","ty","TyCtxt"],true);
  const env=ctx.typeImport(s,["rustc_middle","ty","TypingEnv"],true);
  const source=ctx.typeImport(s,["rustc_middle","mir","MirSource"],true);
  ctx.provide(s,"api",`import type * as m from "${data}";
import type * as p from "${ctx.relative(patch,"inputs")}";
import {BasicBlock,TerminatorKind as Kind} from "${ctx.relative(patch,"inputs")}";
import type {TyCtxt} from "${ty}";
import type {MirSource} from "${source}";
import type {TypingEnv} from "${env}";
export {Some,None,type Option} from "@rc2ts/compat";
export type {TyCtxt};
export type Place<T>=m.Place<T>;
export function PlaceEq<T>(a:Place<T>,b:Place<T>){
    if(!("local" in b&&"projection" in b))throw TypeError("invalid Place");
    return a.local===b.local&&a.projection===b.projection;
}
export function Location(loc:m.Location){return loc;}
export type TerminatorKind<T>=p.TerminatorKind<T>;
export const Operand={Constant:"Constant",Copy:"Copy",Move:"Move",RuntimeChecks:"RuntimeChecks"} as const;
export const TerminatorKind={
    SwitchInt:"SwitchInt" as const,Assert:"Assert" as const,
    Unreachable:Kind.Unreachable,
    goto(target:p.BasicBlock){return Kind.Goto(BasicBlock.new(Number(target)),[]);}
};
type Eval<T>=m.Const<T>&{
    try_eval_bool(tcx:TyCtxt<T>,env:TypingEnv<T>):boolean|null;
    try_eval_bits(tcx:TyCtxt<T>,env:TypingEnv<T>):bigint|null;
};
export type ConstOperand<T>=m.ConstOperand<T>&{const_:Eval<T>};
export type Operand<T>=Exclude<m.Operand<T>,{tag:"Constant"}>|{tag:"Constant";payload:ConstOperand<T>};
type Intrinsic<T>=Exclude<m.NonDivergingIntrinsic<T>,{tag:"Assume"}>|{tag:"Assume";payload:Operand<T>};
type Rvalue<T>=Exclude<m.Rvalue<T>,{kind:"Use"}>|{kind:"Use";Use:[Operand<T>,Extract<m.Rvalue<T>,{kind:"Use"}>["Use"][1]]};
export type StatementKind<T>=Exclude<m.StatementKind<T>,{kind:"Assign"|"Intrinsic"}>|
    {kind:"Intrinsic";Intrinsic:Intrinsic<T>}|{kind:"Assign";Assign:{lhs:Place<T>,rvalue:Rvalue<T>}};
type Switch<T>=Extract<TerminatorKind<T>,{tag:"SwitchInt"}>;
export type Targets<T>=Switch<T>["targets"]&{target_for_value(value:bigint):p.BasicBlock};
export type Branch<T>=Exclude<TerminatorKind<T>,{tag:"SwitchInt"|"Assert"}>|
    {tag:"SwitchInt";discr:Operand<T>;targets:Targets<T>}|
    (Omit<Extract<TerminatorKind<T>,{tag:"Assert"}>,"cond">&{cond:Operand<T>});
export interface Block<T> extends p.BasicBlockData<T>{
    statements:(p.Statement<T>&{kind:StatementKind<T>})[];
    terminator:{kind:Branch<T>;source_info:m.SourceInfo};
}
export interface Body<T> extends p.Body<T>{
    source:MirSource<T>;
    typing_env(tcx:TyCtxt<T>):TypingEnv<T>;
    basic_blocks:Omit<p.Body<T>["basic_blocks"],"iter_enumerated">&{
        iter_enumerated():Iterable<{bb:p.BasicBlock,block:Block<T>}>;
    };
}
`);
  return {api:ctx.relative(s,"api"),patch:ctx.relative(patch)};
}

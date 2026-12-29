// Project the visible data and methods; borrow the existing EarlyBinder
// implementation (including its alias-rigidity fold) for instance costs.
import {aliasRigidity} from "./alias-rigidity";
import {moduleSpec} from "./collection-graph";
import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import {find,same} from "./query-contract";
import type {RecordIndex,RecordScope} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import type {Use} from "./use";
import {WalkBody} from "./walk-body";
import {render,mutableRecords} from "./walk-render";
import {setup} from "./walk-setup";
import {enumChoices} from "./walk-types";

function walkCosts(ctx:RecordIndex,api:string,term:string[],invalid:string[]){
  const s=ctx.scope,trait=find(s,"Visitor");
  const n={visitor:trait.name,entry:"visit_body",bodyType:"Body",local:"visit_local",index:"Local",context:"PlaceContext",location:"Location"};
  const w=setup(ctx,trait,n,trait.owner),c=new WalkBody(ctx,w);c.visit(n.entry);
  const {visit,spec}=render(c);
  const cases=(names:string[])=>names.map(k=>JSON.stringify(k)).join("|");
  const debug=" & ({tag:"+cases(invalid)+";debug():string}|{tag:"+cases(term.filter(k=>!invalid.includes(k)))+"})";
  const data=mutableRecords(c,{
    providers:new Map([["ConstValue",api]]),
    bases:new Map(),fields:new Map(),wrappers:new Map(),
    suffix:new Map([["Operand"," & FunctionLookup<$tcx>"],["AssertKind"," & {is_optional_overflow_check():boolean}"],["TerminatorKind",debug]]),
    imports(i){
      for(const k of ["RuntimeChecks","UnwindAction","SwitchTargets","FunctionLookup","TyCtxt"])i.add(k,api);
      i.add("InstanceTy",api,"Ty");
    },
    source:[],code:[`export interface Place<$tcx> {
    ty(body:Body<$tcx>,tcx:TyCtxt<$tcx>):{ty:InstanceTy<$tcx>};
}`]
  });
  const fields=moduleSpec(w.root)+"/cost",walker=moduleSpec(trait.owner)+"/cost";
  checkSimilarity(w.root.id+"::cost",data.source,data.ts);
  ctx.provide(w.root,"cost",data.ts,fields);
  const code='import {assert_enum} from "@rc2ts/idx";\n'+visit.ts.replace(spec,fields)
    .replace(/if \(!([a-z_]+) \|\| typeof \1 !== "object"\) throw TypeError\("invalid enum"\);/g,"assert_enum($1);")
    .replace('kind.kind === "Intrinsic"','kind.kind === "Intrinsic" && "Intrinsic" in kind')
    .replace('kind.tag === "SwitchInt"','kind.tag === "SwitchInt" && "discr" in kind')
    .replace('kind.tag === "Assert"','kind.tag === "Assert" && "cond" in kind')
    .replace('msg.tag === "Overflow"','msg.tag === "Overflow" && Array.isArray(msg.data)');
  checkSimilarity(trait.owner.id+"::cost",visit.source,code);
  ctx.provide(trait.owner,"cost",code,walker);
  return {walker,fields};
}

function names(s:RecordScope,key:string){
  const choices=enumChoices(find(s,key));
  return [...choices.keys()];
}
function tags(s:RecordScope,key:string,selected?:string[]){
  const all=names(s,key),values=selected??all;
  need(values.every(k=>all.includes(k)),"unknown discriminant in "+key);
  return "export const "+key+"={"+values.map(k=>k+":"+JSON.stringify(k)).join(", ")+"} as const;";
}

export function costInputs(ctx:RecordIndex,uses:Use[]){
  const s=ctx.scope;
  const imports=new Set(["rustc_middle::mir::visit","rustc_middle::mir","rustc_middle::ty","rustc_middle::ty::TyCtxt","rustc_middle::ty::Ty","rustc_span::bug"]);
  for(const u of uses){
    const path=u.path.join("::");
    need(!u.vis&&!u.extern&&imports.delete(path)&&u.glob===path.startsWith("rustc_middle::mir")&&
      (u.glob||u.local===u.path.at(-1)),"cost import "+path);
  }
  const bug=s.macro(["bug"]);
  need(!imports.size&&bug?.owner.id==="rustc_span::macros"&&bug.name==="bug"&&
    ["Option","Some","matches","unreachable","Clone"].every(k=>s.prelude(k)),"shadowed cost helper");
  const mir=definition(s,"Body","struct","rustc_middle::mir");
  const sty=definition(s,"ty::EarlyBinder","type","rustc_middle::ty::sty");
  const fold=definition(sty,"ir::TypeFoldable","trait","rustc_type_ir::fold");
  const tcx=definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  const session=find(tcx,"Session").owner;
  const instance=definition(s,"ty::Instance","struct","rustc_middle::ty::instance");
  const ty=definition(s,"ty::TypingEnv","struct","rustc_middle::ty");
  same(s,"ty::Ty",find(s,"Ty"));
  same(s,"Visitor",find(mir,"visit::Visitor"));
  for(const k of ["Location","Operand","Statement","Terminator","StatementKind","TerminatorKind","NonDivergingIntrinsic","RuntimeChecks","Rvalue","ConstValue","Const","UnwindAction"])
    same(s,k,find(mir,k));
  signature(sty,"pub type EarlyBinder<'tcx,T>=ir::EarlyBinder<TyCtxt<'tcx>,T>;");
  signature(session,"pub fn ub_checks(&self)->bool");
  signature(session,"pub fn overflow_checks(&self)->bool");
  signature(session.parent?.()?.child("options"),"inline_mir_preserve_debug:Option<bool>=(None,parse_opt_bool,");
  signature(instance,"pub fn instantiate_mir<T>(&self,tcx:TyCtxt<'tcx>,v:EarlyBinder<'tcx,T>)->T where T:TypeFoldable<TyCtxt<'tcx>>+Copy,");
  signature(ty.child("util"),"pub fn needs_drop(self,tcx:TyCtxt<'tcx>,typing_env:ty::TypingEnv<'tcx>)->bool");
  signature(tcx,"pub fn intrinsic(self,def_id:impl IntoQueryKey<DefId>)->Option<ty::IntrinsicDef>");
  signature(mir.child("statement"),"pub fn const_fn_def(&self)->Option<(DefId,GenericArgs<'tcx>)>");
  signature(mir.child("statement"),"pub fn ty<D>(&self,local_decls:&D,tcx:TyCtxt<'tcx>)->PlaceTy<'tcx> where D:?Sized+HasLocalDecls<'tcx>,");
  signature(mir.child("consts"),"Val(ConstValue,Ty<'tcx>),");
  signature(mir.child("terminator"),"pub fn all_targets(&self)->&[BasicBlock]");
  signature(mir.child("terminator"),"pub fn is_optional_overflow_check(&self)->bool");
  signature(mir.child("syntax"),"pub enum RuntimeChecks{UbChecks,ContractChecks,OverflowChecks,}");
  signature(mir.child("syntax"),"pub enum UnwindAction{Continue,Unreachable,Terminate(UnwindTerminateReason),Cleanup(BasicBlock),}");
  const invalid=["Yield","CoroutineDrop","FalseEdge","FalseUnwind"],term=names(mir,"TerminatorKind");
  const all=[...invalid,"Goto","SwitchInt","UnwindResume","UnwindTerminate","Return","Unreachable","Call","TailCall","Drop","Assert","InlineAsm"];
  need(term.length===all.length&&term.every(k=>all.includes(k)),"unexpected terminator");
  const values=names(mir,"ConstValue");
  const api=moduleSpec(s)+"/api",{walker,fields}=walkCosts(ctx,api,term,invalid);
  const binder=aliasRigidity(ctx,sty);
  ctx.provide(s,"api",`import {impl, type EarlyBinder as Bound} from "${binder}";
import type {Interner,Ty as Value} from "${ctx.relative(fold,"rigidInputs")}";
import type {DefId} from "${ctx.typeImport(find(mir,"DefId").owner,["DefId"],true)}";
import type {GenericArgs} from "${ctx.typeImport(find(mir,"GenericArgs").owner,["GenericArgs"],true)}";
import type {Option} from "@rc2ts/compat";
import type {BasicBlock} from "${ctx.typeImport(mir,["BasicBlock"],true)}";
export {type Option,type bool,usize,bug,unreachable} from "@rc2ts/compat";
export {iter,unwrap_or} from "@rc2ts/host";
export {Visitor} from "${walker}";
export type {Body,Statement,Terminator,Location} from "${fields}";
export type Operand<T>=import("${fields}").Operand<T>;
export type TypingEnv<T>=import("${ctx.typeImport(ty,["TypingEnv"],true)}").TypingEnv<T>;
export type Ty<T>=Value<Interner>&{needs_drop(tcx:TyCtxt<T>,env:TypingEnv<T>):boolean};
export type TyCtxt<T>=Interner&{
    intrinsic(id:DefId):object|null;
    sess:{
        opts:{unstable_opts:{inline_mir_preserve_debug:Option<boolean>}};
        ub_checks():boolean;
        overflow_checks():boolean;
    }
};
export const EarlyBinder=new impl<Interner,Value<Interner>>();
export interface Instance<T>{
    instantiate_mir(tcx:TyCtxt<T>,bound:Bound<Interner,Value<Interner>>):Ty<T>;
}
export type ConstValue={tag:${values.map(k=>JSON.stringify(k)).join("|")}};
export class Val<T>{
    readonly tag="Val" as const;
    constructor(readonly data:[ConstValue,import("${ctx.typeImport(ty,["Ty"],true)}").Ty<T>]){}
}
export type UnwindAction={tag:"Continue"|"Unreachable"|"Terminate"|"Cleanup"};
export interface SwitchTargets {all_targets():readonly BasicBlock[]}
export interface FunctionLookup<T>{const_fn_def():Option<[DefId,GenericArgs<T>]>}
${tags(mir,"UnwindAction",["Cleanup"])}
${tags(mir,"Operand",["Constant","RuntimeChecks"])}
${tags(mir,"StatementKind",["Intrinsic","Assign"])}
${tags(mir,"TerminatorKind")}
${tags(mir,"Rvalue",["Use"])}
${tags(mir,"Const",["Val"])}
${tags(mir,"ConstValue",["ZeroSized"])}
${tags(mir,"NonDivergingIntrinsic")}
export enum RuntimeChecks {UbChecks,ContractChecks,OverflowChecks}
`,api);
  return ctx.relative(s,"api");
}

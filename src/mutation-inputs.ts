import {read} from "./choice-head";
import {moduleSpec} from "./collection-graph";
import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import {lintTrait} from "./mir-lints";
import {find,same} from "./query-contract";
import {receiverWalk} from "./receiver-mir";
import {decl} from "./receiver-types";
import {stringToken} from "./record-code";
import type {RecordIndex,RecordScope} from "./record-index";
import {need} from "./traversal-model";
import type {Use} from "./use";
import {enumChoices} from "./walk-types";

function borrowDiagnostic(s:RecordScope,name:string){
  const b=find(s,"diagnostics::"+name),d=decl(b);
  same(b.owner,"Span",find(s,"Span"));
  need(d.attrs.length===1&&d.attrs[0].join("")==="derive(Diagnostic)","enum diagnostic derive");
  const c=read(d.row.slice(d.start),`enum @name{
    #[diag(@@modify)]#[note(@@temporary)]Modify{#[note(@@definition)]konst:Span,},
    #[diag(@@borrow)]#[note(@@fresh)]#[note(@@explain)]MutBorrow{
       #[note(@@method)]method_call:Option<Span>,
       #[note(@@other)]konst:Span,
    },
  }`,{name:[name]});
  const text=(key:string)=>{
    const v=stringToken(c[key][0]);
    need(v&&!/[{}]/.test(v),"expected literal diagnostic");
    return JSON.stringify(v);
  };
  return `export const diagnostics={${name}:{
    Modify(d:{konst:Span}){
        return {tag:"Modify" as const,message:${text("modify")},notes:[${text("temporary")}],
            konst:d.konst,definition:${text("definition")}};
    },
    MutBorrow(d:{method_call:Option<Span>,konst:Span}){
        return {tag:"MutBorrow" as const,message:${text("borrow")},notes:[${text("fresh")},${text("explain")}],
            method_call:d.method_call,method:d.method_call===null?null:${text("method")},
            konst:d.konst,definition:${text("other")}};
    }
}};
type Cases=typeof diagnostics.${name};
export type Diagnostic=ReturnType<Cases[keyof Cases]>;`;
}

export function mutationInputs(ctx:RecordIndex,uses:Use[],key:string,lookup:string,diagnostic:string){
  const s=ctx.scope,imports=new Set(["rustc_hir::HirId","rustc_lint_defs::builtin::"+key,
    "rustc_middle::mir::visit::Visitor","rustc_middle::mir","rustc_middle::ty","rustc_middle::ty::TyCtxt",
    "rustc_middle::ty::TypeVisitableExt","rustc_span::Span","rustc_span::def_id::DefId","crate::diagnostics"]);
  for(const u of uses){
    const path=u.path.join("::");
    need(!u.vis&&!u.extern&&imports.delete(path)&&u.glob===(path==="rustc_middle::mir")&&
      (u.glob||u.local===u.path.at(-1)),"unexpected mutation import "+path);
  }
  need(!imports.size&&["Option","Some","None","matches"].every(k=>s.prelude(k)),"missing mutation imports");
  const lint=find(s,key);
  need(lint.owner.id==="rustc_lint_defs::builtin"&&ctx.recordExport?.(lint.owner,key,"export const "+key+" = new Lint("),"builtin lint");
  const mir=definition(s,"Body","struct","rustc_middle::mir");
  for(const k of ["TyCtxt","HirId","DefId","Span"])same(mir,k,find(s,k));
  const ty=definition(s,"ty::TypingEnv","struct","rustc_middle::ty");
  const context=definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  const ir=definition(s,"TypeVisitableExt","trait","rustc_type_ir::visit");
  const query=context.parent?.()?.parent?.()?.child("queries");
  signature(query,"query def_span(def_id:DefId)->Span");
  signature(query,"query type_of(key:DefId)->ty::EarlyBinder<'tcx,Ty<'tcx>>");
  signature(ty,"pub fn opt_associated_item(self,def_id:DefId)->Option<AssocItem>");
  signature(ty.child("assoc"),"pub fn is_method(&self)->bool");
  signature(ty,"pub fn non_body_analysis(tcx:TyCtxt<'tcx>,def_id:impl IntoQueryKey<DefId>,)->TypingEnv<'tcx>");
  signature(ty.child("util"),"pub fn needs_drop(self,tcx:TyCtxt<'tcx>,typing_env:ty::TypingEnv<'tcx>)->bool");
  signature(context,"pub fn emit_node_span_lint(self,lint:&'static Lint,hir_id:HirId,span:impl Into<MultiSpan>,decorator:impl for<'a> Diagnostic<'a>,)");
  signature(ir,"fn has_param(&self)->bool");
  signature(ir.parent?.()?.child("binder"),"pub fn instantiate_identity(self)->Unnormalized<I,T>");
  signature(ir.parent?.()?.child("binder"),"pub fn no_bound_vars(self)->Option<T>");
  signature(ir.parent?.()?.child("unnormalized"),"pub fn skip_norm_wip(self)->T");
  const info=[...enumChoices(find(mir,"LocalInfo")).keys()];
  const others=info.filter(k=>k!=="ConstRef").map(k=>JSON.stringify(k)).join("|");
  const base=lintTrait(ctx,find(s,"crate::MirLint"),{run:"run_lint",cxTy:"TyCtxt",bodyType:"Body"});
  const api=moduleSpec(s)+"/api",{walker,fields}=receiverWalk(ctx,api,lookup);
  const emit=borrowDiagnostic(s,diagnostic);
  ctx.provide(s,"api",`import type {HirId} from "${ctx.typeImport(s,["rustc_hir","HirId"],true)}";
import type {DefId} from "${ctx.typeImport(find(mir,"DefId").owner,["DefId"],true)}";
import type {TypingEnv} from "${ctx.typeImport(ty,["TypingEnv"],true)}";
import type {Span,GenericArgs} from "${fields}";
import type {Option} from "@rc2ts/compat";
import {${key}} from "${ctx.link(lint.owner)}";
export {${key},type Span,type HirId,type DefId,type TypingEnv};
export {Visitor} from "${walker}";
export {ReadBody as Body,${lookup},type Local,type Place,type Statement,type Location} from "${fields}";
export {Option,Some,None} from "@rc2ts/compat";
export {iter,and_then} from "@rc2ts/host";
export type Rvalue<T>=import("${fields}").Rvalue<T>;
export const Rvalue={Ref:"Ref"} as const,StatementKind={Assign:"Assign"} as const;
export const BorrowKind={Mut:"Mut"} as const,PlaceElem={Deref:"Deref"} as const;
export const LocalInfo={ConstRef:"ConstRef"} as const;
export type LocalInfo={tag:"ConstRef";def_id:DefId}|{tag:${others}};
export interface ScopeData{as_ref():{unwrap_crate_local():{lint_root:HirId}}}
export interface ConstTy<T>{
    kind():{tag:"FnDef";def_id:DefId;fn_args:{no_bound_vars():Option<GenericArgs<T>>}}|{tag:"Other"};
}
${emit}
export interface ItemTy<T>{
    has_param():boolean;
    needs_drop(tcx:TyCtxt<T>,typing_env:TypingEnv<T>):boolean;
}
export interface TyCtxt<T>{
    readonly ty:{TypingEnv:{non_body_analysis(tcx:TyCtxt<T>,id:DefId):TypingEnv<T>}};
    type_of(id:DefId):{instantiate_identity():{skip_norm_wip():ItemTy<T>}};
    def_span(id:DefId):Span;
    opt_associated_item(id:DefId):{is_method():boolean}|null;
    emit_node_span_lint(lint:typeof ${key},root:HirId,span:Span,diag:Diagnostic):void;
}
`,api);
  return {base,api:ctx.relative(s,"api")};
}

// Shared pass + read-only visitation graph. The extra method signatures
// narrow caller-supplied MIR values; none of the queries is a free function.
import {find,inputMethod,same} from "./query-contract";
import {signature,variantTags} from "./lint-handler";
import {publishPassGraph} from "./patch-env";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import type {Directives} from "./use";
import {setup} from "./walk-setup";
import {WalkBody} from "./walk-body";
import {publishWalkBody} from "./walk-collect";
import {enumChoices} from "./walk-types";

export function readVisitor(ctx:RecordIndex,hooks:string[],name="Visitor"){
  const trait=find(ctx.scope,name),mir=trait.owner.parent?.();
  need(mir?.id==="rustc_middle::mir","MIR visitor");
  const methods={visitor:trait.name,entry:"visit_body",bodyType:"Body",local:"visit_local",
    index:"Local",context:"PlaceContext",location:"Location"};
  const c=new WalkBody(ctx,setup({...ctx,scope:mir},trait,methods,trait.owner));
  c.visit(methods.entry);
  for(const hook of hooks)need(c.methods.has(hook)||c.w.base.code.has(hook),"missing visitor method "+hook);
  return c;
}

export function collectorInputs(ctx:RecordIndex,d:Directives){
  const names=new Set(["rustc_middle::mir::visit::Visitor","rustc_middle::mir","rustc_middle::mir::Location",
    "rustc_middle::mir::MentionedItem","rustc_middle::ty::adjustment::PointerCoercion","rustc_middle::ty",
    "rustc_middle::ty::TyCtxt","rustc_span::Spanned","crate::PassPolicy"]);
  for(const u of d.uses){
    const path=u.path.join("::");
    need(!u.vis&&!u.extern&&!u.glob&&names.delete(path)&&u.local===u.path.at(-1),"collection use "+path);
  }
  const s=ctx.scope,root=s.parent?.();
  need(root&&!names.size&&!d.modules.length,"collection modules");
  const pass=find(s,"crate::MirPass").owner;
  need(pass.parent?.()===root,"pass manager");
  same(root,"PassPolicy",find(s,"PassPolicy"));
  signature(pass,"fn run_pass(&self,tcx:TyCtxt<'tcx>,body:&mut Body<'tcx>);");
  signature(pass,"fn policy(&self,ctx:&PassCtx<'_>)->PassPolicy;");
  const mir=find(s,"mir::Body").owner,trait=find(s,"Visitor");
  const op=mir.child("statement"),ty=find(s,"ty::Ty").owner,sty=ty.child("sty");
  const ir=ty.find(["ClosureArgs"])?.owner.find(["crate","TyKind"])?.owner;
  need(op&&sty&&ir?.id==="rustc_type_ir::ty_kind"&&mir.id==="rustc_middle::mir","mir declarations");
  for(const k of ["TyCtxt","Location","MentionedItem","Spanned"])same(mir,k,find(s,k));
  same(mir,"visit::Visitor",trait);
  const ptr=find(s,"PointerCoercion"),syntax=find(mir,"CastKind").owner;
  same(syntax,"PointerCoercion",ptr);
  signature(mir,"pub enum MentionedItem<'tcx>{Fn(Ty<'tcx>),Drop(Ty<'tcx>),UnsizeCast{source_ty:Ty<'tcx>,target_ty:Ty<'tcx>},Closure(Ty<'tcx>),}");
  signature(find(s,"Spanned").owner,"pub struct Spanned<T>{pub node:T,pub span:Span,}");
  signature(mir,"impl<'tcx> HasLocalDecls<'tcx> for Body<'tcx>");
  inputMethod(ctx,mir,"impl<'tcx> Body<'tcx>","fn source_info(&self,location:Location)->&SourceInfo");
  inputMethod(ctx,mir,"impl<'tcx> Body<'tcx>","fn set_mentioned_items(&mut self,mentioned_items:Vec<Spanned<MentionedItem<'tcx>>>)");
  inputMethod(ctx,op,"impl<'tcx> Place<'tcx>","fn ty<D:?Sized>(&self,local_decls:&D,tcx:TyCtxt<'tcx>)->PlaceTy<'tcx> where D:HasLocalDecls<'tcx>,");
  inputMethod(ctx,op,"impl<'tcx> Operand<'tcx>","fn ty<D>(&self,local_decls:&D,tcx:TyCtxt<'tcx>)->Ty<'tcx> where D:?Sized+HasLocalDecls<'tcx>,");
  inputMethod(ctx,find(mir,"Const").owner,"impl<'tcx> Const<'tcx>","fn ty(&self)->Ty<'tcx>");
  inputMethod(ctx,sty,"impl<'tcx> Ty<'tcx>","fn builtin_deref(self,explicit:bool)->Option<Ty<'tcx>>");
  inputMethod(ctx,sty,"impl<'tcx> Ty<'tcx>","fn kind(self)->TyKind<'tcx>");
  signature(sty,"pub type TyKind<'tcx>=ir::TyKind<TyCtxt<'tcx>>;");
  signature(syntax,"PointerCoercion(PointerCoercion,CoercionSource),");
  signature(ptr.owner,"ReifyFnPointer(hir::Safety),");
  signature(ptr.owner,"ClosureFnPointer(hir::Safety),");
  const unsize=enumChoices(ptr).get("Unsize");
  need(unsize&&!unsize.tuple&&!unsize.fields,"coercion unit");
  const c=readVisitor(ctx,["visit_rvalue","visit_terminator"]);
  publishPassGraph(ctx,root);
  const {spec,visitor}=publishWalkBody(c),manager="./@"+pass.id.split("::").at(-1);
  const tags=[...enumChoices(find(mir,"CastKind")).keys()].filter(k=>k!=="PointerCoercion").map(k=>JSON.stringify(k)).join("|");
  ctx.provide(s,"api",`export {Visitor} from "${visitor}";
export type {TyCtxt} from "${manager}";
export type {Location} from "${spec}";
export namespace mir {
    export enum TerminatorKind {Call="Call",TailCall="TailCall",Drop="Drop",InlineAsm="InlineAsm"}
    export const Rvalue={Cast:"Cast"} as const;
    export enum InlineAsmOperand {SymFn="SymFn"}
    export enum CastKind {PointerCoercion="PointerCoercion"}
}
${variantTags(ptr.owner,ptr.name)}
${variantTags(ir,"TyKind","ty")}
import type * as m from "${spec}";
import type {TyCtxt} from "${manager}";
import type {CastKind} from "types/rustc_middle/mir/syntax";
export type Spanned<T> = {node:T,span:m.Span};
export type MentionedItem<L> = {tag:"Fn"|"Drop"|"Closure";data:m.Ty<L>}|{tag:"UnsizeCast";source_ty:m.Ty<L>;target_ty:m.Ty<L>};
export const MentionedItem={
    Fn:<L>(data:m.Ty<L>):MentionedItem<L>=>({tag:"Fn",data}),Drop:<L>(data:m.Ty<L>):MentionedItem<L>=>({tag:"Drop",data}),
    Closure:<L>(data:m.Ty<L>):MentionedItem<L>=>({tag:"Closure",data}),
    UnsizeCast:<L>({source_ty,target_ty}:{source_ty:m.Ty<L>,target_ty:m.Ty<L>}):MentionedItem<L>=>({tag:"UnsizeCast",source_ty,target_ty}),
};
export type Ty<L> = m.Ty<L> & {builtin_deref(explicit:boolean):Ty<L>|null;kind():ty};
export type Cast = {tag:"Subtype"}|CastKind & ({tag:"PointerCoercion",PointerCoercion:[{tag:PointerCoercion},unknown]}|{tag:${tags}});
export type Op<L>=m.Operand<L>&{ty(body:m.Body<L>,tcx:TyCtxt<L>):Ty<L>};
export type Place<L>=m.Place<L>&{ty(body:m.Body<L>,tcx:TyCtxt<L>):{ty:m.Ty<L>}};
type Asm<L>=Exclude<m.InlineAsmOperand<L>,{tag:"SymFn"}>|{tag:"SymFn",value:m.ConstOperand<L>&{const_:m.Const<L>&{ty():m.Ty<L>}}};
type Term<K,L>=K extends {func:unknown}?K&{func:Op<L>}:K extends {place:unknown}?K&{place:Place<L>}:K extends {operands:unknown}?Omit<K,"operands">&{operands:readonly Asm<L>[]}:K;
type Kind<L>=Exclude<m.StatementKind<L>,{kind:"Assign"}>|{kind:"Assign",Assign:{lhs:m.Place<L>,rvalue:mir.Rvalue<L>}};
type Block<L>=Omit<m.BasicBlockData<L>,"statements"|"terminator">&{terminator:mir.Terminator<L>,statements:readonly (Omit<m.Statement<L>,"kind">&{kind:Kind<L>})[]};
export namespace mir {
    export type Rvalue<L>=Exclude<m.Rvalue<L>,{kind:"Cast"}>|{kind:"Cast",Cast:[Cast,Op<L>,Ty<L>]};
    export type Terminator<L>={source_info:m.SourceInfo,kind:Term<m.TerminatorKind<L>,L>};
    export interface Body<L> extends m.Body<L>{
        basic_blocks:readonly Block<L>[];
        source_info(loc:m.Location):m.SourceInfo;
        set_mentioned_items(items:Spanned<MentionedItem<L>>[]):void;
    }
}
`);
  return ctx.relative(s,"api");
}

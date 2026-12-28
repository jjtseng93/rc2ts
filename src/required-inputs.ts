// The input supplies MIR constant queries and clauses, while the real MIR
// and type-IR visitors provide both walks and the default recursion.
import {definition} from "./expansion-bridge";
import {decl} from "./receiver-types";
import {find,inputMethod,same} from "./query-contract";
import {signature,variantTags} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import type {Directives} from "./use";
import {readVisitor} from "./item-collector-inputs";
import {publishWalkBody} from "./walk-collect";
import {typeVisitor} from "./type-visitation";

export function requiredInputs(ctx:RecordIndex,d:Directives){
  const names=new Set(["rustc_middle::mir::visit::Visitor","rustc_span::Span",
    ...["Body","Const","ConstOperand","Location","traversal"].map(n=>"rustc_middle::mir::"+n),
    "rustc_middle::ty",...["TyCtxt","TypeSuperVisitable","TypeVisitable","TypeVisitableExt","TypeVisitor"].map(n=>"rustc_middle::ty::"+n)]);
  for(const u of d.uses){
    const path=u.path.join("::");
    need(!u.vis&&!u.extern&&!u.glob&&names.delete(path)&&u.local===u.path.at(-1),"constant use "+path);
  }
  need(!names.size&&!d.modules.length,"constant imports");
  const s=ctx.scope,mir=definition(s,"Body","struct","rustc_middle::mir");
  for(const name of ["ConstOperand","Const","Location","Span","TyCtxt"])same(s,name,find(mir,name));
  signature(mir,"pub source:MirSource<'tcx>,");
  const operand=find(mir,"ConstOperand");
  need(decl(operand).attrs.some(t=>t[0]==="derive"&&t.includes("Copy")),"MIR constant is no longer Copy");
  signature(operand.owner,"pub struct ConstOperand<'tcx>{pub span:Span,pub user_ty:Option<UserTypeAnnotationIndex>,pub const_:Const<'tcx>,}");
  inputMethod(ctx,mir,"impl<'tcx> MirSource<'tcx>","fn def_id(&self)->DefId");
  inputMethod(ctx,mir,"impl<'tcx> Body<'tcx>","fn set_required_consts(&mut self,required_consts:Vec<ConstOperand<'tcx>>)");
  inputMethod(ctx,find(s,"Const").owner,"impl<'tcx> Const<'tcx>","fn is_required_const(&self)->bool");
  const traversal=find(s,"traversal::reverse_postorder").owner;
  need(traversal===mir.child("traversal")&&ctx.load(traversal)?.includes("export function reverse_postorder<"),"MIR traversal unavailable");
  signature(traversal,"pub fn reverse_postorder<'a,'tcx>(body:&'a Body<'tcx>,)->impl Iterator<Item=(BasicBlock,&'a BasicBlockData<'tcx>)>+ExactSizeIterator+DoubleEndedIterator");
  const tcx=find(s,"TyCtxt").owner,ty=find(s,"ty::Ty").owner,queries=ty.parent?.()?.child("queries");
  signature(tcx,"pub fn features(self)->&'tcx rustc_feature::Features");
  const features=definition(tcx,"rustc_feature::Features","struct","rustc_feature::unstable");
  signature(features,"(incomplete,gca_const_items,");
  signature(queries,"query clauses_of(key:DefId)->ty::GenericClauses<'tcx>{");
  inputMethod(ctx,find(ty,"GenericClauses").owner,"impl<'tcx> GenericClauses<'tcx>","fn instantiate_identity(self,tcx:TyCtxt<'tcx>)->InstantiatedClauses<'tcx>");
  signature(ty,"impl<'tcx> IntoIterator for InstantiatedClauses<'tcx>{type Item=(Unnormalized<'tcx,Clause<'tcx>>,Span);");
  signature(ty.child("structural_impls"),"impl<'tcx> TypeVisitable<TyCtxt<'tcx>> for ty::Clause<'tcx>{");
  const visit=definition(s,"TypeVisitor","trait","rustc_type_ir::visit");
  for(const key of ["TypeVisitable","TypeSuperVisitable","TypeVisitableExt"])definition(s,key,"trait",visit.id);
  signature(visit,"fn has_escaping_bound_vars(&self)->bool{");
  const consts=find(s,"ty::Const").owner,ir=visit.parent?.();
  need(ir,"type IR");
  signature(consts,"pub type Const<'tcx>=ir::Const<TyCtxt<'tcx>>;");
  signature(consts,"pub type ConstKind<'tcx>=ir::ConstKind<TyCtxt<'tcx>>;");
  const cv=find(ir,"Const").owner,kinds=find(ir,"ConstKind").owner;
  signature(cv,"impl<I:Interner> TypeSuperVisitable<I> for Const<I>{");
  signature(cv,"impl<I:Interner> TypeVisitable<I> for Const<I>{");
  signature(cv,"pub fn kind(self)->ConstKind<I>{");
  signature(kinds,"Alias(ty::IsRigid,ty::AliasConst<I>),");
  inputMethod(ctx,kinds,"impl<I:Interner> AliasConst<I>","fn type_of(self,interner:I)->ty::Unnormalized<I,I::Ty>");
  const mark=find(ir,"Unnormalized").owner;
  signature(mark,"#[derive(TypeVisitable_Generic,GenericTypeVisitable)]");
  signature(mark,"pub fn skip_normalization(self)->T{");
  const {spec,visitor}=publishWalkBody(readVisitor(ctx,["visit_const_operand","visit_basic_block_data"]));
  const v=typeVisitor(ctx,visit);
  ctx.provide(s,"api",`export {Visitor} from "${visitor}";
export type {Location,Span} from "${spec}";
import type * as m from "${spec}";
export * as traversal from "${ctx.link(traversal)}";
import type * as t from "rustc_middle/mir/traversal/@imports";
import type { Interner } from "rustc_type_ir/visit/@inputs";
export { TypeVisitor } from "${v.spec}";
import type { TypeSuperVisitable,TypeVisitable } from "${v.spec}";
import type {DefId} from "types/rustc_span/def_id";
export interface TyCtxt<L> extends Interner {
    features():{gca_const_items():boolean};
    clauses_of(id:DefId):{instantiate_identity(tcx:TyCtxt<L>):Iterable<[TypeVisitable<TyCtxt<L>>,m.Span]>};
}
${variantTags(kinds,"ConstKind","ConstTag")}
export namespace ty {
    export const ConstKind=ConstTag;
    export type Const<L>=m.TyConst<L>&TypeSuperVisitable<TyCtxt<L>>&{
        has_escaping_bound_vars():boolean;
        kind():{tag:ConstTag.Alias,Alias:[unknown,{type_of(tcx:TyCtxt<L>):{skip_normalization():m.Ty<L>}}]}|{tag:Exclude<ConstTag,ConstTag.Alias>,Alias?:undefined};
    }
}
export type InputConstOperand<L>=m.ConstOperand<L>&{const_:m.Const<L>&{is_required_const():boolean}};
type Constants<T,L> = T extends m.ConstOperand<L>?InputConstOperand<L> :
    T extends number|string|symbol|bigint|boolean ? T :
    T extends (...args:never[])=>unknown ? T :
    T extends object ? { [K in keyof T]: Constants<T[K],L> } : T;
export type Block<L>=t.BasicBlockData<L>&m.BasicBlockData<L>&Constants<m.BasicBlockData<L>,L>;
export interface Body<L> extends t.Body<L,Block<L>,m.BasicBlock>{
    source:{def_id():DefId};
    set_required_consts(items:m.ConstOperand<L>[]):void;
}
export type ConstOperand<L>=m.ConstOperand<L>;
export const ConstOperand={
    copy<L>({span,user_ty,const_}:m.ConstOperand<L>){return {span,user_ty,const_};}
};
export const Const = {
    Ty<L>(ty:m.Ty<L>,ct:ty.Const<L>&m.TyConst<L>):m.Const<L>{return {tag:"Ty",data:[ty,ct]};}
};
`);
  return ctx.relative(s,"api");
}

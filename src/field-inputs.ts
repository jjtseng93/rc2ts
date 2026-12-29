import {read,type Captures} from "./choice-head";
import {find,inputMethod,same} from "./query-contract";
import {stringToken} from "./record-code";
import {decl} from "./receiver-types";
import {signature,variantTags} from "./lint-handler";
import type {RecordIndex,RecordScope} from "./record-index";
import {need} from "./traversal-model";
import type {Directives} from "./use";
import {readVisitor} from "./item-collector-inputs";
import {publishWalkBody} from "./walk-collect";
import {lintTrait} from "./mir-lints";
import {restrictions} from "./field-guards";

function diagnostic(s:RecordScope,name:string,primary:string,descr=false){
  const b=find(s,"diagnostics::"+name),d=decl(b);
  need(d.attrs.length===2&&d.attrs[0].join("")==="derive(Diagnostic)","derived diagnostic");
  const head=read(d.attrs[1],"diag(@@msg)");
  same(b.owner,"Span",find(s,"Span"));
  same(b.owner,"Symbol",find(s,"rustc_span::Symbol"));
  const data=read(d.row.slice(d.start),"struct @name{#[primary_span]pub @primary:Span,#[label(@@label)] pub restriction_span:Span,pub name:Symbol,"+
    (descr?"pub descr:&'static str,":"")+"pub restriction_path:String,}",{name:[name],primary:[primary]});
  const message=stringToken(head.msg[0]),label=stringToken(data.label[0]);
  need(message&&label&&!/[{}]/.test(message.replace(descr?/\{\$(?:name|restriction_path|descr)\}/g:/\{\$(?:name|restriction_path)\}/g,"")),"diagnostic fields");
  return `    ${name}(fields:{${primary}:m.Span;restriction_span:m.Span;name:Symbol;${descr?"descr:string;":""}restriction_path:string}){
        return {kind:"${name}" as const,message:${JSON.stringify(message)},label:${JSON.stringify(label)},${primary}:fields.${primary},restriction_span:fields.restriction_span,name:fields.name,${descr?"descr:fields.descr,":""}restriction_path:fields.restriction_path};
    },`;
}

export function fieldInputs(ctx:RecordIndex,d:Directives,a:Captures){
  const names=new Set(["rustc_hir::def::CtorOf","rustc_hir::def::DefKind","rustc_middle::mir::visit::PlaceContext",
    "rustc_middle::mir::visit::Visitor","rustc_middle::mir::*","rustc_middle::ty","rustc_middle::ty::TyCtxt","rustc_span::Span","crate::diagnostics"]);
  for(const u of d.uses){
    const path=u.path.join("::")+(u.glob?"::*":"");
    need(!u.vis&&!u.extern&&names.delete(path)&&(u.glob||u.local===u.path.at(-1)),"restriction use "+path);
  }
  const s=ctx.scope;
  need(!names.size&&!d.modules.length,"restriction imports");
  const mir=find(s,"Body").owner,hir=find(s,"DefKind").owner,ty=find(s,"ty::Ty").owner,op=mir.child("statement");
  const ir=ty.find(["ClosureArgs"])?.owner.find(["crate","TyKind"])?.owner;
  need(mir.id==="rustc_middle::mir"&&op&&ir?.id==="rustc_type_ir::ty_kind","MIR operands");
  for(const k of ["Place","Body","Rvalue","Statement","Terminator","Location","AggregateKind","ConstOperand","TyCtxt","Span"])same(mir,k,find(s,k));
  same(hir,"CtorOf",find(s,"CtorOf"));
  signature(hir,"Ctor(CtorOf,CtorKind),");
  signature(ty,"pub fn parent(self,id:DefId)->DefId");
  signature(ty,"pub fields:IndexVec<FieldIdx,FieldDef>,");
  signature(ty,"pub mut_restriction:RestrictionKind,");
  signature(ty.parent?.()?.child("queries"),"query def_kind(def_id:DefId)->DefKind");
  signature(ty.parent?.()?.child("queries"),"query adt_def(key:DefId)->ty::AdtDef<'tcx>");
  signature(mir,"pub tainted_by_errors:Option<ErrorGuaranteed>,");
  signature(mir,"pub instance:InstanceKind<'tcx>,");
  signature(ty.child("instance"),"pub fn def_id(self)->DefId");
  signature(op,"pub struct PlaceTy<'tcx>{pub ty:Ty<'tcx>,pub variant_index:Option<VariantIdx>,}");
  inputMethod(ctx,op,"impl<'tcx> Place<'tcx>","fn iter_projections(self,)->impl Iterator<Item=(PlaceRef<'tcx>,PlaceElem<'tcx>)>+DoubleEndedIterator");
  signature(op,"pub fn ty<D>(&self,local_decls:&D,tcx:TyCtxt<'tcx>)->PlaceTy<'tcx> where D:?Sized+HasLocalDecls<'tcx>,");
  inputMethod(ctx,find(mir,"Const").owner,"impl<'tcx> Const<'tcx>","fn ty(&self)->Ty<'tcx>");
  signature(ty.child("sty"),"pub fn kind(self)->TyKind<'tcx>");
  for(const method of ["is_enum(self)->bool","variant(self,idx:VariantIdx)->&'tcx VariantDef",
    "variants(self)->&'tcx IndexSlice<VariantIdx,VariantDef>","non_enum_variant(self)->&'tcx VariantDef",
    "variant_with_ctor_id(self,cid:DefId)->&'tcx VariantDef","variant_descr(self)->&'static str"])
    signature(ty.child("adt"),"pub fn "+method);
  const c=readVisitor(ctx,["visit_const_operand","visit_place","visit_terminator","visit_statement","visit_rvalue"]);
  need(c.w.base.used.predicates.has("is_mutating_use"),"place context predicate");
  const base=lintTrait(ctx,find(s,"crate::MirLint"),{run:"run_lint",cxTy:"TyCtxt",bodyType:"Body"});
  const {spec,visitor}=publishWalkBody(c),{inputs,projection}=restrictions(ctx,ty);
  ctx.provide(s,"api",`export {Visitor,type PlaceContext,is_mutating_use} from "${visitor}";
export type {Location,Span,Terminator,Statement} from "${spec}";
export {assert} from "@rc2ts/compat";
import type * as m from "${spec}";
import type {VariantIdx} from "types/rustc_abi";
import type {Symbol} from "types/rustc_span";
import type {DefId} from "types/rustc_span/def_id";
import type * as flags from "${inputs}";
import {Rule,RestrictionKind as Tag} from "${projection}";

${variantTags(hir,"CtorOf")}
${variantTags(hir,"DefKind")}
${variantTags(ir,"TyKind")}
export namespace ty {
    export const Adt=TyKind.Adt,FnDef=TyKind.FnDef;
    export const RestrictionKind={
        Unrestricted:new Rule(Tag.Unrestricted,null),
        Restricted(id:flags.DefId,span:m.Span){return new Rule(Tag.Restricted,[id,span]);}
    };
    export type FieldDef={name:Symbol;mut_restriction:Rule};
}
export const diagnostics={
${diagnostic(s,a.ConstructionOfTyWithMutRestrictedField[0],"construction_span",true)}
${diagnostic(s,a.MutOfRestrictedField[0],"mut_span")}
};
export type Diagnostic=ReturnType<(typeof diagnostics)[keyof typeof diagnostics]>;
export type Variant={name:Symbol;fields:readonly ty.FieldDef[]};
export interface AdtDef{
    is_enum():boolean;
    variants():readonly Variant[];
    variant(i:VariantIdx):Variant;
    variant_descr():string;
    non_enum_variant():Variant;
    variant_with_ctor_id(id:DefId):Variant;
}
export interface TyCtxt<L> extends flags.TyCtxt{
    dcx():{emit_err(d:Diagnostic):void};
    parent(id:DefId):DefId;
    adt_def(id:DefId):AdtDef;
    def_kind(id:DefId):{tag:DefKind.Ctor;Ctor:[CtorOf,unknown]}|{tag:Exclude<DefKind,DefKind.Ctor>};
}
export type TypeKind={tag:TyKind.Adt;Adt:[AdtDef,unknown]}|{tag:TyKind.FnDef;FnDef:[DefId,unknown]}|{tag:Exclude<TyKind,TyKind.Adt|TyKind.FnDef>};
type Ty<L>=m.Ty<L>&{kind():TypeKind};
export type ConstOperand<L>=m.ConstOperand<L>&{const_:m.Const<L>&{ty():Ty<L>}};
export type Base<L>=m.PlaceRef<L>&{ty(body:Body<L>,tcx:TyCtxt<L>):{ty:Ty<L>;variant_index:VariantIdx|null}};
export type Place<L>=m.Place<L>&{iter_projections():Iterable<[Base<L>,m.PlaceElem<L>]>};
export type Rvalue<L>=m.Rvalue<L>;
export const Rvalue={Aggregate:"Aggregate"} as const;
export const AggregateKind={Adt:"Adt"} as const;
type Inputs<T,L> = T extends m.ConstOperand<L>?ConstOperand<L> :
    T extends m.Place<L>?Place<L> :
    T extends number|string|symbol|bigint|boolean ? T :
    T extends (...args:never[])=>unknown ? T :
    T extends object ? { [K in keyof T]: Inputs<T[K],L> } : T;
export type Body<L>=m.Body<L>&Inputs<m.Body<L>,L>&{
    source:{instance:{def_id():flags.DefId}};
    tainted_by_errors:object|null;
};
`);
  return {api:ctx.relative(s,"api"),base};
}

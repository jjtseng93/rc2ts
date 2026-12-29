import {definition} from "./expansion-bridge";
import {featureSymbol} from "./feature-issues";
import {signature} from "./lint-handler";
import {printMode} from "./print-mode";
import {variants} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

export function printInputs(ctx:RecordIndex,macro:string,labels:[string,string]){
  const s=ctx.scope;
  const adt=definition(s,"AdtDef","struct","rustc_middle::ty::adt"),ty=definition(s,"Ty","struct","rustc_middle::ty");
  const tcx=definition(s,"TyCtxt","struct",ty.id+"::context"),sty=definition(s,"ty::TyKind","type",ty.id+"::sty");
  const ir=definition(sty,"ir::TyKind","enum","rustc_type_ir::ty_kind");
  const ast=definition(ir,"Mutability","enum","rustc_ast_ir");
  definition(s,"bug","macro","rustc_span::macros");
  for(const idx of ["FieldIdx","VariantIdx"]){
    definition(s,idx,"struct","rustc_abi::layout");
    need(s.find([idx])?.indexType,"typed pattern index");
  }
  need(["std::fmt","core::fmt","alloc::fmt"].includes(s.find(["fmt"])?.external??"")&&
    ["format","write","matches","Some","Ok","String"].every(name=>s.prelude(name)),"standard formatting inputs");
  signature(ty,"pub struct VariantDef{pub def_id:DefId,pub ctor:Option<(CtorKind,DefId)>,pub name:Symbol,pub discr:VariantDiscr,pub fields:IndexVec<FieldIdx,FieldDef>,");
  signature(ty,"pub struct FieldDef{pub did:DefId,pub name:Symbol,");
  signature(adt,"pub fn did(self)->DefId{");
  signature(adt,"pub fn variant(self,idx:VariantIdx)->&'tcx VariantDef{");
  signature(adt,"pub fn non_enum_variant(self)->&'tcx VariantDef{");
  signature(adt,"pub fn is_union(self)->bool{");
  signature(tcx,"pub fn is_diagnostic_item(self,name:Symbol,did:DefId)->bool{");
  signature(ty.child("print")?.child("pretty"),"pub fn def_path_str(self,def_id:impl IntoQueryKey<DefId>)->String{");
  signature(sty,"pub type TyKind<'tcx> =ir::TyKind<TyCtxt<'tcx>>;");
  signature(sty,"pub fn kind(self)->TyKind<'tcx>{");
  signature(sty,"pub fn ty_adt_def(self)->Option<AdtDef<'tcx>>{");
  signature(ast,"pub fn prefix_str(self)->&'static str{");
  need(ctx.load(ast)?.includes("prefix_str(self: Mutability):"),"Mutability methods");
  const row=ir.source().items.get("TyKind")!.row;
  const list=variants(row.slice(row.indexOf("{")+1,-1)),keys=[...list.keys()];
  need(list.get("Ref")?.tuple?.map(t=>t.join("")).join(";")==="Region<I>;I::Ty;Mutability"&&
    list.get("Tuple")?.tuple?.[0].join("")==="I::Tys","Ref/Tuple variants");
  const ref=keys.indexOf("Ref"),tuple=keys.indexOf("Tuple");
  const mode=printMode(ctx,macro);
  const syms=labels.map(name=>name+":"+JSON.stringify(featureSymbol(s,name)));
  const api=ctx.provide(s,"api",`export {type fmt,type bool,type str,withGuard,format,write,Some,None,Ok,bug} from "@rc2ts/fmt";
export {${mode.mode},${mode.helper}} from "${mode.spec}";
import type {Mutability as Mut} from "${ctx.relative(ast)}";
export {MutabilityImpl as Mutability} from "${ctx.relative(ast)}";
export const Ref=${ref},Tuple=${tuple};
export const sym={${syms.join(", ")}};
export type FieldIdx=number;
export type VariantIdx=number;
interface VariantDef {
    readonly ctor:object|null;
    readonly name:string;
    readonly fields:readonly {readonly name:string}[];
}
export interface AdtDef<D>{
    variant(idx:VariantIdx):VariantDef;
    did():D;
    non_enum_variant():VariantDef;
    is_union():boolean;
}
export interface TyCtxt<D>{
    def_path_str(id:D):string;
    is_diagnostic_item(name:string,id:D):boolean;
}
export interface Ty<D>{
    ty_adt_def():AdtDef<D>|null;
    kind():{tag:typeof Ref;mutbl:Mut}|{tag:${keys.map((_,i)=>i).filter(i=>i!==ref).join("|")}};
    to_string():string;
}
`);
  return {...mode,api};
}

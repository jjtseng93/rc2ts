import {find,inputMethod,same} from "./query-contract";
import {signature,variantTags} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import type {Directives} from "./use";
import {readVisitor} from "./item-collector-inputs";
import {publishWalkBody} from "./walk-collect";

export function paramInputs(ctx:RecordIndex,d:Directives,receiver:string){
  const s=ctx.scope,names=new Set(["rustc_hir","rustc_hir::def_id::LocalDefId","rustc_index::IndexVec",
    "rustc_middle::middle::deduced_param_attrs::DeducedParamAttrs","rustc_middle::middle::deduced_param_attrs::UsageSummary",
    ...["MutatingUseContext","NonMutatingUseContext","PlaceContext","Visitor"].map(k=>"rustc_middle::mir::visit::"+k),
    "rustc_middle::mir::*","rustc_middle::ty","rustc_middle::ty::Ty","rustc_middle::ty::TyCtxt","rustc_session::config::OptLevel"]);
  for(const u of d.uses){
    const p=u.path.join("::")+(u.glob?"::*":"");
    need(!u.vis&&!u.extern&&names.delete(p)&&(u.glob||u.local===(p==="rustc_hir"?"hir":u.path.at(-1))),"parameter import "+p);
  }
  need(!names.size&&!d.modules.length&&s.prelude("matches")&&s.prelude("Option"),"parameter imports");
  const trace=s.macro(["tracing","trace"]),instrument=s.macro(["tracing","instrument"]);
  need(trace?.owner.id==="tracing::macros"&&instrument?.owner.id==="tracing_attributes","tracing macros");
  const log=s.expand(["tracing","trace"],["?",receiver,".","usage"]);
  need(log&&/^\$crate:tracing-/.test(log[0])&&log.includes("TRACE")&&log.includes("usage"),"trace level");
  const mir=find(s,"Body").owner,op=mir.child("statement"),ty=find(s,"Ty").owner;
  const ir=ty.find(["ClosureArgs"])?.owner.find(["crate","TyKind"])?.owner;
  need(mir.id==="rustc_middle::mir"&&op&&ir?.id==="rustc_type_ir::ty_kind","parameter types");
  for(const k of ["Place","Body","Local","IndexVec","Terminator","Location","TyCtxt","Ty"])same(mir,k,find(s,k));
  signature(mir,"pub arg_count:usize,");
  signature(mir,"pub spread_arg:Option<Local>,");
  signature(mir,"const RETURN_PLACE=0;");
  inputMethod(ctx,op,"impl<'tcx> Place<'tcx>","fn is_indirect_first_projection(&self)->bool");
  const tcx=find(s,"TyCtxt").owner,queries=ty.parent?.()?.child("queries");
  signature(tcx,"pub fn lang_items(self)->&'tcx rustc_attr_ir::lang_items::LanguageItems{self.get_lang_items(())}");
  signature(queries,"query get_lang_items(_:())->&'tcx LanguageItems");
  signature(queries,"query type_of(key:DefId)->ty::EarlyBinder<'tcx,Ty<'tcx>>");
  signature(queries,"query is_mir_available(key:DefId)->bool");
  signature(queries,"query constness(key:DefId)->hir::Constness");
  signature(queries,"query optimized_mir(key:DefId)->&'tcx mir::Body<'tcx>");
  signature(find(s,"hir::Constness").owner,"pub enum Constness{Const{always:bool},NotConst,}");
  signature(ty.child("sty"),"pub fn kind(self)->TyKind<'tcx>");
  signature(ty.child("sty"),"pub fn fn_sig(self,tcx:TyCtxt<'tcx>)->PolyFnSig<'tcx>");
  signature(ir,"pub fn inputs_and_output(self)->ty::Binder<I,I::Tys>");
  const binder=ir.parent?.()?.child("binder");
  signature(binder,"pub fn instantiate_identity(self)->Unnormalized<I,T>");
  signature(binder,"pub fn skip_binder(self)->T");
  signature(ir.parent?.()?.child("unnormalized"),"pub fn skip_norm_wip(self)->T");
  const config=find(s,"OptLevel").owner,options=config.parent?.()?.child("options");
  signature(config,"pub enum OptLevel{No,Less,More,Aggressive,Size,SizeMin,}");
  signature(find(s,"IndexVec").owner,"pub fn from_elem_n(elem:T,n:usize)->Self where T:Clone,");
  signature(options,"optimize:OptLevel[TRACKED],");
  signature(options,"incremental:Option<PathBuf>[UNTRACKED],");
  const langs=find(tcx,"rustc_attr_ir::lang_items::LanguageItems").owner;
  need(ctx.load(langs)?.includes(" freeze_trait: get("),"freeze getter");
  const attr=find(s,"DeducedParamAttrs").owner;
  const provider=ctx.load(attr);
  need(provider?.includes("export class DeducedParamAttrs")&&provider.includes("class UsageSummary extends BitFlags8"),"usage provider");
  same(attr,"UsageSummary",find(s,"UsageSummary"));
  signature(attr,"pub struct UsageSummary(u8);");
  signature(attr,"pub struct DeducedParamAttrs{pub usage:UsageSummary,}");
  const {spec,visitor,methods,forInputs}=publishWalkBody(readVisitor(ctx,["visit_terminator","visit_place"]));
  for(const k of ["MutatingUseContext","NonMutatingUseContext"]){
    same(find(s,"Visitor").owner,k,find(s,k));
    need(methods.includes("export enum "+k+" "),"usage contexts");
  }
  const id=ctx.typeImport(s,["rustc_span","def_id","LocalDefId"],true);
  const contract=`export type Place<L>=m.Place<L>&{is_indirect_first_projection():boolean};
type Inputs<T,L> = T extends m.Place<L>?Place<L> :
    T extends number|string|symbol|bigint|boolean ? T :
    T extends (...args:never[])=>unknown ? T :
    T extends object ? { [K in keyof T]: Inputs<T[K],L> } : T;
export type Terminator<L>=Inputs<m.Terminator<L>,L>&m.Terminator<L>;
export type Body<L>=m.Body<L>&Inputs<m.Body<L>,L>&{
    arg_count:number;
    spread_arg:m.Local|null;
};
`;
  ctx.provide(s,"api",`import type * as m from "${spec}";
export type {Location,Local} from "${spec}";
export {RETURN_PLACE} from "${spec}";
export {Visitor} from "${forInputs(contract)}";
export {type PlaceContext,MutatingUseContext,NonMutatingUseContext} from "${visitor}";
import type {LanguageItems} from "${ctx.link(langs)}";
import type {LocalDefId} from "${id}";
export type {LocalDefId};
import {OptLevel} from "@/rustc_session/config";
export {OptLevel};
export {matchesPayload as matches} from "@rc2ts/collections";
export {trace} from "@rc2ts/flow";
${variantTags(ir,"TyKind","ty")}
type Kind<L>={tag:ty.Tuple;Tuple:readonly Ty<L>[]} | {tag:Exclude<ty,ty.Tuple>};
export type Ty<L>=m.Ty<L>&{
    kind():Kind<L>;
    fn_sig(tcx:TyCtxt<L>):{inputs_and_output():{skip_binder():readonly Ty<L>[]}};
};
export interface TyCtxt<L>{
    sess:{opts:{optimize:(typeof OptLevel)[keyof typeof OptLevel];incremental:string|null}};
    lang_items():LanguageItems;
    type_of(d:LocalDefId):{instantiate_identity():{skip_norm_wip():Ty<L>}};
    is_mir_available(d:LocalDefId):boolean;
    constness(d:LocalDefId):{tag:"Const";always:boolean}|{tag:"NotConst"};
    optimized_mir(d:LocalDefId):Body<L>;
    arena:{alloc_from_iter<T>(items:readonly T[]):readonly T[]};
}
${contract}`);
  return {api:ctx.relative(s,"api"),attrs:ctx.link(attr)};
}

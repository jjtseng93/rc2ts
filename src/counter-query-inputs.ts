import type {RecordIndex} from "./record-index";
import type {Directives} from "./use";
import {inside,read,type Captures} from "./choice-head";
import {need} from "./traversal-model";
import {find} from "./query-contract";
import {verifyEvent} from "./linked-schema";
import {stringToken} from "./record-code";
import {attributePatterns} from "./lint-find";
import {signature} from "./lint-handler";
import {instanceMir} from "./instance-bodies";
import {choices} from "./filtered-records";

export function queryCounterInputs(ctx:RecordIndex,d:Directives,a:Captures){
  const s=ctx.scope,c=find(s,"CoverageKind").owner,base=find(s,"CoverageCounters").owner,f=find(s,"make_node_counters").owner;
  const names=new Set(["rustc_attr_ir::CoverageAttrKind","rustc_attr_ir::find_attr","rustc_hir","rustc_hir::def::DefKind","rustc_index::bit_set::DenseBitSet",
    "rustc_middle::middle::codegen_fn_attrs::CodegenFnAttrFlags","rustc_middle::mir::Body","rustc_middle::mir::Statement","rustc_middle::mir::StatementKind",
    "rustc_middle::ty","rustc_middle::ty::TyCtxt","rustc_middle::util::Providers","rustc_span::def_id::LocalDefId","tracing::trace"]);
  for(const [owner,items] of [[c,["BasicCoverageBlock","CoverageCodegenInfo","CoverageKind","MappingKind"]],
    [base,["CoverageCounters","transcribe_counters"]],[f,["make_node_counters"]]] as const){
    for(const item of items)names.add((owner===c?owner.id:owner.id.replace(/^[^:]+/,"crate"))+"::"+item);
  }
  for(const u of d.uses)need(!u.vis&&!u.extern&&!u.glob&&names.delete(u.path.join("::"))&&
    (u.path[0]==="rustc_hir"&&u.path.length===1?u.local==="hir":u.local===u.path.at(-1)),"query binding "+u.local);
  need(!names.size&&!d.modules.length&&base.parent?.()===s.parent?.()&&f.parent?.()===base,"query dependencies");
  const logs=[a.log0,a.log1,a.log2,a.log3].map(args=>{
    verifyEvent(s,"trace",args,"trace");
    const text=stringToken(args[0]);
    need(text!==undefined&&text.match(/[{}]/g)?.length===2&&text.includes("{def_id:?}"),"query trace");
    return JSON.stringify(text);
  });
  const row=inside(a.select,"(");
  read(row,"tcx,def_id,Coverage(kind)=>kind");
  const attrs=attributePatterns(s,"find_attr",row,"tcx","def_id","Coverage(kind)","kind");
  const fields=attrs.get("Coverage")?.tuple;
  need(fields?.length===1&&fields[0].join("")==="CoverageAttrKind","coverage attribute");
  const tag=[...attrs.keys()].indexOf("Coverage"),attr=find(s,"CoverageAttrKind").owner;
  signature(attr,"pub enum CoverageAttrKind{On,Off,}");
  const spec=ctx.typeImport(s,["CoverageAttrKind"]);
  need(spec.startsWith("enum:")||spec===attr.id+"::CoverageAttrKind","attribute flags");
  const util=find(s,"Providers").owner,queries=util.parent?.()?.child("queries");
  signature(util,"pub queries:crate::queries::Providers,");
  signature(queries,"query def_kind(def_id:DefId)->DefKind");
  signature(queries,"query coverage_attr_on(key:LocalDefId)->bool");
  signature(queries,"query is_eligible_for_coverage(key:LocalDefId)->bool");
  signature(queries,"query coverage_codegen_info(key:ty::InstanceKind<'tcx>)->Option<&'tcx mir::coverage::CoverageCodegenInfo>");
  signature(queries,"query codegen_fn_attrs(def_id:DefId)->&'tcx CodegenFnAttrs");
  signature(queries,"query constness(key:DefId)->hir::Constness");
  const ty=find(s,"TyCtxt").owner.parent?.(),flags=find(s,"CodegenFnAttrFlags").owner;
  signature(ty,"pub fn instance_mir(self,instance:ty::InstanceKind<'tcx>)->&'tcx Body<'tcx>");
  signature(ty,"pub fn opt_local_parent(self,id:LocalDefId)->Option<LocalDefId>");
  signature(ty,"pub fn is_automatically_derived(self,def_id:DefId)->bool");
  signature(ty,"impl<'tcx> rustc_attr_ir::HasAttrs<'tcx,TyCtxt<'tcx>> for LocalDefId{fn get_attrs(self,tcx:&TyCtxt<'tcx>)->&'tcx[rustc_attr_ir::Attribute]");
  signature(flags,"pub struct CodegenFnAttrFlags(u32);");
  signature(flags,"const NAKED=1<<2;");
  signature(find(s,"hir::Constness").owner,"pub enum Constness{Const{always:bool},NotConst,}");
  signature(find(s,"LocalDefId").owner,"pub fn to_def_id(self)->DefId{DefId{krate:LOCAL_CRATE,index:self.local_def_index}}");
  const defs=find(s,"DefKind");
  signature(defs.owner,"pub fn is_fn_like(self)->bool");
  const body=find(s,"Body").owner;
  signature(body,"pub coverage_mir_info:Option<Box<coverage::CoverageMirInfo>>,");
  signature(body,"pub source_scopes:IndexVec<SourceScope,SourceScopeData<'tcx>>,");
  signature(body,"pub inlined:Option<(ty::Instance<'tcx>,Span)>,");
  signature(body,"pub inlined_parent_scope:Option<SourceScope>,");
  signature(body,"pub statements:ThinVec<Statement<'tcx>>,");
  signature(find(s,"Statement").owner,"pub kind:StatementKind<'tcx>,");
  const statements=choices(find(s,"StatementKind"));
  need(statements.get("Coverage")?.tuple?.length===1,"coverage statement");
  const others=[...statements.keys()].filter(k=>k!=="Coverage").map(k=>JSON.stringify(k)).join("|");
  const tags=[...choices(defs).keys()].map(k=>JSON.stringify(k)).join("|");
  const reduction=ctx.load(f),counter=ctx.load(base),data=ctx.load(c);
  need(reduction?.includes("export function make_node_counters<")&&counter?.includes("export function transcribe_counters(")&&
    counter.includes("export class CoverageCounters{")&&data?.includes("export interface CoverageCodegenInfo {"),"counter providers");
  const {fields:bind,instance}=instanceMir(ctx),values=ctx.link(c,c.id);
  ctx.provide(s,"api",`
import type * as ty from "${bind}";
import type {CoverageMirInfo,CoverageCodegenInfo,CoverageKind as Marker} from "${values}";
import {CoverageAttrKind} from "${spec}";
export {CoverageAttrKind,type ty,type CoverageCodegenInfo};
export {CounterId,BasicCoverageBlock} from "${values}";
export {type bool,type Option,None,Some} from "@rc2ts/compat";
export {DenseBitSet} from "@rc2ts/collections";
export {trace} from "@rc2ts/flow";

export const CodegenFnAttrFlags={NAKED:4} as const;
export const hir={Constness:{Const:"Const"}} as const;
export const DefKind={Fn:"Fn",AssocFn:"AssocFn"} as const;
export const StatementKind={Coverage:"Coverage"} as const;
export type CoverageKind=Marker;
export const CoverageKind={VirtualCounter:"VirtualCounter"} as const;
export const MappingKind={Code:"Code",Branch:"Branch"} as const;
export const Coverage=${tag};
type Attr={tag:1|2}|{tag:0;v0:number|{tag:number}|{tag:typeof Coverage;v0:CoverageAttrKind}};
export interface LocalDefId{
    local_def_index:number;
    to_def_id():ty.DefId;
    get_attrs(tcx:TyCtxt<unknown>):readonly Attr[];
}
export function find_attr(tcx:TyCtxt<unknown>,id:LocalDefId,kind:typeof Coverage){
    for(let attr of id.get_attrs(tcx)){
        if(attr.tag!==0)continue;
        const value=attr.v0;
        if(typeof value==="object"&&value.tag===kind&&"v0" in value)return value.v0;
    }
    return null;
}
export interface Statement<T>{
    source_info:{scope:number};
    kind:{tag:"Coverage";Coverage:CoverageKind}|{tag:${others}};
}
export interface Body<T>{
    basic_blocks:readonly {statements:readonly Statement<T>[]}[];
    source_scopes:readonly {inlined:readonly [import("${instance}").Instance<T>,bigint]|null;inlined_parent_scope:number|null}[];
    coverage_mir_info:CoverageMirInfo|null;
}
export interface TyCtxt<T>{
    def_kind(id:LocalDefId):{tag:${tags};is_fn_like():boolean};
    constness(id:LocalDefId):{tag:"Const";always:boolean}|{tag:"NotConst"};
    codegen_fn_attrs(id:LocalDefId):{flags:{contains(mask:number):boolean}};
    is_automatically_derived(id:ty.DefId):boolean;
    opt_local_parent(id:LocalDefId):LocalDefId|null;
    coverage_attr_on(id:LocalDefId):boolean;
    instance_mir(instance:ty.InstanceKind<T>):Body<T>;
}
export interface Queries{
    is_eligible_for_coverage(tcx:TyCtxt<unknown>,id:LocalDefId):boolean;
    coverage_attr_on(tcx:TyCtxt<unknown>,id:LocalDefId):boolean;
    coverage_codegen_info<T>(tcx:TyCtxt<T>,instance:ty.InstanceKind<T>):CoverageCodegenInfo|null;
}
export interface Providers{queries:Partial<Queries>}
`.trimStart());
  return {api:ctx.relative(s,"api"),base:ctx.link(base),flow:ctx.link(f),logs};
}

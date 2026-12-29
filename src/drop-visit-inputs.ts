// Resolve both sides of the visitor boundary. Only the caller supplies
// type queries, a dataflow engine and the checker's diagnostic sink.
import {contextQueries,dropChecker} from "./drop-qualifications";
import {readVisitor} from "./item-collector-inputs";
import {signature,variantTags} from "./lint-handler";
import {find,same} from "./query-contract";
import type {RecordIndex,RecordScope} from "./record-index";
import {typeName} from "./record-fields";
import {need} from "./traversal-model";
import {publishWalkBody} from "./walk-collect";
import {enumChoices} from "./walk-types";

function verifyQueries(s:RecordScope,cx:RecordScope,check:RecordScope){
  const mir=find(s,"mir::Body").owner,tcx=find(s,"TyCtxt"),ty=tcx.owner.parent?.(),root=ty?.parent?.();
  need(mir.id==="rustc_middle::mir"&&root?.id==="rustc_middle"&&ty?.id==="rustc_middle::ty","const MIR context");
  same(cx,"TyCtxt",tcx);
  same(cx,"mir::Body",find(s,"mir::Body"));
  same(cx,"rustc_allow_const_fn_unstable",find(s,"rustc_allow_const_fn_unstable"));
  same(check,"ConstCx",find(s,"ConstCx"));
  for(const k of ["Location","BasicBlock"])same(mir,k,find(s,k));
  for(const k of ["Place","Location","Local","Span"])same(mir,k,find(check,k));
  signature(mir,"pub is_cleanup:bool,");
  const statement=mir.child("statement");
  signature(statement,"pub fn ty<D>(&self,local_decls:&D,tcx:TyCtxt<'tcx>)->PlaceTy<'tcx> where D:?Sized+HasLocalDecls<'tcx>,");
  signature(statement,"pub fn as_local(&self)->Option<Local>{self.as_ref().as_local()}");
  signature(statement,`pub fn as_local(&self)->Option<Local>{match *self{
    PlaceRef{local,projection:[]}=>Some(local),_=>None,}}`);
  return verifyConstContext(cx);
}

export function verifyConstContext(cx:RecordScope){
  const mir=find(cx,"mir::Body").owner,tcx=find(cx,"TyCtxt"),ty=tcx.owner.parent?.(),root=ty?.parent?.();
  need(mir.id==="rustc_middle::mir"&&root?.id==="rustc_middle"&&ty?.id==="rustc_middle::ty","const MIR context");
  same(mir,"TyCtxt",tcx);
  signature(mir,"pub source:MirSource<'tcx>,");
  signature(mir,"pub fn def_id(&self)->DefId");
  signature(mir,"pub fn typing_env(&self,tcx:TyCtxt<'tcx>)->TypingEnv<'tcx>");
  const ids=find(cx,"DefId").owner;
  same(ids,"LocalDefId",find(cx,"LocalDefId"));
  for(const name of ["DefId","LocalDefId"]){
    same(ty,name,find(ids,name));
    signature(ty,`impl<'tcx>rustc_attr_ir::HasAttrs<'tcx,TyCtxt<'tcx>> for ${name}{
      fn get_attrs(self,tcx:&TyCtxt<'tcx>)->&'tcx[rustc_attr_ir::Attribute]{`);
  }
  signature(ids,"pub fn expect_local(self)->LocalDefId");
  signature(ids,"pub fn to_def_id(self)->DefId");
  signature(ids,"pub fn is_local(self)->bool");
  signature(root.child("hir")?.child("map"),"pub fn hir_body_const_context(self,local_def_id:LocalDefId)->Option<ConstContext>");
  signature(ty,"pub fn trait_of_assoc(self,def_id:DefId)->Option<DefId>");
  signature(ty,"pub fn is_const_trait(self,def_id:DefId)->bool");
  signature(tcx.owner,"pub fn intrinsic(self,def_id:impl IntoQueryKey<DefId>)->Option<ty::IntrinsicDef>");
  signature(tcx.owner,"pub fn features(self)->&'tcx rustc_feature::Features");
  const features=find(tcx.owner,"rustc_feature::Features").owner;
  signature(features,'(internal,staged_api,"1.0.0",None),');
  signature(features,'(unstable,const_precise_live_drops,"1.46.0",Some(73255)),');
  signature(ty.child("intrinsic"),"pub const_stable_indirect:bool,");
  const stab=find(ty,"rustc_attr_ir::ConstStability");
  signature(root.child("queries"),"query lookup_const_stability(def_id:DefId)->Option<rustc_attr_ir::ConstStability>");
  signature(stab.owner,"pub const_stable_indirect:bool,");
  signature(stab.owner,"pub fn is_const_stable(&self)->bool");
  const hir=find(cx,"hir::ConstContext").owner;
  signature(hir,"pub enum ConstContext{ConstFn,Static(Mutability),Const{allow_const_fn_promotion:bool,},}");
  return variantTags(hir,"ConstContext");
}

function verifyAnalysis(check:RecordScope){
  const flow=find(check,"FlowSensitiveAnalysis"),qualifs=find(check,"Qualif");
  for(const q of ["HasMutInterior","NeedsDrop","NeedsNonConstDrop"]){
    same(qualifs.owner,q,find(check,q));
    signature(qualifs.owner,"impl Qualif for "+q+"{");
  }
  signature(find(check,"TypeVisitableExt").owner,"fn has_opaque_types(&self)->bool");
  signature(qualifs.owner,"fn in_any_value_of_ty<'tcx>(cx:&ConstCx<'_, 'tcx>,ty:Ty<'tcx>)->bool;");
  signature(flow.owner,"pub(super) fn new(ccx:&'mir ConstCx<'mir,'tcx>)->Self");
  signature(flow.owner,"type Domain=State;");
  signature(flow.owner,"pub(super) fn contains(&self,local:Local)->bool");
  signature(check,`type QualifResults<'mir,'tcx,Q>=rustc_mir_dataflow::ResultsCursor<'mir,'tcx,FlowSensitiveAnalysis<'mir,'tcx,Q>>;`);
  const analysis=find(check,"Analysis").owner,cursor=find(check,"rustc_mir_dataflow::ResultsCursor").owner;
  same(flow.owner,"Analysis",find(check,"Analysis"));
  signature(analysis,`fn iterate_to_fixpoint<'mir>(self,tcx:TyCtxt<'tcx>,body:&'mir mir::Body<'tcx>,
      pass_name:Option<&'static str>,)->Results<'tcx,Self>`);
  signature(find(analysis,"Results").owner,"pub fn into_results_cursor<'mir>(self,body:&'mir Body<'tcx>)->ResultsCursor<'mir,'tcx,A>");
  signature(cursor,"pub fn seek_before_primary_effect(&mut self,target:Location)");
  signature(cursor,"pub fn get(&self)->&A::Domain");
  const ops=find(check,"ops::LiveDrop").owner;
  signature(ops,"pub(crate) struct LiveDrop<'tcx>{pub dropped_at:Span,pub dropped_ty:Ty<'tcx>,pub needs_non_const_drop:bool,}");
  same(ops,"NonConstOp",find(check,"NonConstOp"));
  signature(check,"pub fn check_op_spanned<O:NonConstOp<'tcx>>(&mut self,op:O,span:Span)");
}

export function dropVisitInputs(ctx:RecordIndex,skip:number){
  const s=ctx.scope,cx=find(s,"ConstCx").owner,check=find(s,"Checker").owner;
  need(s.parent?.()===cx&&check.parent?.()===cx,"visitor and checker must share context");
  const context=verifyQueries(s,cx,check);
  verifyAnalysis(check);
  const symbol=s.find(["sym","const_precise_live_drops"]);
  need(symbol?.symbolValue!==undefined&&symbol.owner.id.startsWith("rustc_span::"),"live drop feature name");
  const terms=enumChoices(find(s,"mir::TerminatorKind"));
  const tags=[...terms.keys()].map(name=>"    "+typeName(name)+":"+JSON.stringify(name)+",").join("\n");
  const {spec,visitor}=publishWalkBody(readVisitor(ctx,["visit_basic_block_data","visit_terminator"]));
  const api=ctx.relative(s,"api"),inputs=ctx.relative(check,"api");
  const {spec:env,unstable}=contextQueries(ctx,cx,api);
  const checker=dropChecker(ctx,check,env,inputs);
  ctx.provide(check,"api",`import type {ConstCx} from "${env}";
import type {Checker} from "${checker}";
import type * as mir from "${spec}";
import type {TyCtxt,Body,Ty} from "${api}";
export type {Span,Local,Location} from "${spec}";
export type {DenseBitSet} from "@rc2ts/collections";
export type {Diag} from "types/rustc_errors";
export type {ErrorGuaranteed} from "types/rustc_span";
export {type Option,type Vec,None} from "@rc2ts/compat";

export interface Place extends mir.Place<unknown> {
    ty(body:Body,tcx:TyCtxt):{ty:Ty};
    as_local():mir.Local|null;
}
export interface Cursor {
    seek_before_primary_effect(location:mir.Location):void;
    get():{contains(local:mir.Local):boolean};
}
export type Key = "HasMutInterior"|"NeedsDrop"|"NeedsNonConstDrop";
export interface Qualif {in_any_value_of_ty(ccx:ConstCx,ty:Ty):boolean}
export class QualifResults {
    private cursor:Cursor|null=null;
    constructor(readonly Q:Qualif){}
    get_or_insert_with(create:()=>Cursor){return this.cursor??=create();}
}
export namespace ops {
    export interface LiveDrop {dropped_at:mir.Span;dropped_ty:Ty;needs_non_const_drop:boolean}
    export function LiveDrop(fields:LiveDrop){return fields;}
}
export interface Analysis {
    readonly qualifs:Record<Key,Qualif>;
    readonly FlowSensitiveAnalysis:{
        new:(ccx:ConstCx,Q:Qualif)=>{
            iterate_to_fixpoint(tcx:TyCtxt,body:Body,pass_name:string|null):{into_results_cursor(body:Body):Cursor};
        };
    };
    check_op_spanned(self:Checker,op:ops.LiveDrop,span:mir.Span):void;
}
`);
  ctx.provide(s,"api",`import type * as mir from "${spec}";
import type {ThinVec} from "@rc2ts/collections";
import type {Analysis,Place} from "${inputs}";
import type {TypingEnv} from "types/rustc_middle/ty";
import type {Symbol} from "types/rustc_span";
export type {TypingEnv,Symbol};
export {Visitor} from "${visitor}";
export type {Location,BasicBlock} from "${spec}";
export {trace} from "@rc2ts/flow";
export {find_attr,find_data_attr} from "@rc2ts/compat";

export const sym = {const_precise_live_drops:${JSON.stringify(symbol.symbolValue)}} as const;
export const RustcDoNotConstCheck=${skip},RustcAllowConstFnUnstable=${unstable};
export const TerminatorKind={
${tags}
} as const;
${context}

export type Attribute =
    | {tag:0;v0:number|{tag:number}|{tag:typeof RustcAllowConstFnUnstable;v0:ThinVec<Symbol>;v1:mir.Span}}
    | {tag:1|2};
export interface LocalDefId {
    get_attrs(tcx:TyCtxt):readonly Attribute[];
    to_def_id():DefId;
}
export interface DefId {
    get_attrs(tcx:TyCtxt):readonly Attribute[];
    expect_local():LocalDefId;
    is_local():boolean;
}
export interface Ty extends mir.Ty {has_opaque_types():boolean}
export interface TyCtxt extends Analysis {
    hir_body_const_context(id:LocalDefId):ConstContext|null;
    sess:{opts:{unstable_opts:{force_unstable_if_unmarked:boolean}}};
    features():{staged_api():boolean;const_precise_live_drops():boolean};
    trait_of_assoc(id:DefId):DefId|null;
    is_const_trait(id:DefId):boolean;
    lookup_const_stability(id:DefId):{is_const_stable():boolean;const_stable_indirect:boolean}|null;
    intrinsic(id:DefId):{const_stable_indirect:boolean}|null;
}

type DropPlace<K>=K extends {tag:"Drop"} ? K & {place:Place}: K;
export interface Terminator extends mir.Terminator<unknown>{
    kind:DropPlace<mir.TerminatorKind<unknown>>;
}
export interface BasicBlockData extends mir.BasicBlockData<unknown> {
    is_cleanup:boolean;
    terminator:Terminator;
}
export interface Body extends mir.Body<unknown>{
    basic_blocks:BasicBlockData[];
    local_decls:(mir.LocalDecl<unknown> & {ty:Ty})[];
    source:{def_id():DefId};
    typing_env(tcx:TyCtxt):TypingEnv;
}
`);
  return {api,env,checker,terms};
}

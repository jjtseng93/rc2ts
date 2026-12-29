import {definition} from "./expansion-bridge";
import {obligationConstructor} from "./inherent-cast";
import {signature} from "./lint-handler";
import {obligationCause} from "./obligation-cause";
import type {RecordIndex} from "./record-index";
import {regionFolder} from "./region-folder";
import {need} from "./traversal-model";
import {witnessOperations} from "./witness-operations";

export function witnessInputs(ctx:RecordIndex,name:string,checked:boolean){
  const s=ctx.scope;
  const ty=definition(s,"Ty","struct","rustc_middle::ty");
  const tcx=definition(s,"TyCtxt","struct",ty.id+"::context");
  const def=definition(s,"DefId","struct","rustc_span::def_id");
  const query=definition(s,"rustc_middle::query::Providers","struct","rustc_middle::queries");
  const canonical=definition(s,"QueryRegionConstraint","struct","rustc_middle::infer::canonical");
  const witness=definition(s,"ty::CoroutineWitnessTypes","struct","rustc_type_ir::ty_kind");
  const layout=definition(s,"rustc_middle::mir::CoroutineLayout","struct","rustc_middle::mir::query");
  const binder=definition(s,"ty::Binder","type",ty.id+"::sty");
  definition(s,"ty::List","type",ty.id+"::list");
  definition(s,"ty::Region","type",ty.id+"::region");
  for(const t of ["EarlyBinder","BoundRegion","BoundRegionKind","BoundVariableKind","TypingMode"])definition(s,"ty::"+t,"type",binder.id);
  const pred=definition(s,"ty::ArgOutlivesClause","type",ty.id+"::predicate");
  definition(s,"ty::ClauseKind","type",pred.id);
  const root=definition(s,"ty::BoundVar","struct","rustc_type_ir");
  const index=root.orderedIndex?.(["BoundVar"]);
  need(index?.name==="BoundVar","bound variable index");
  const visit=definition(s,"TypeVisitableExt","trait",root.id+"::visit");
  const infer=definition(s,"TyCtxtInferExt","trait","rustc_infer::infer");
  const engine=definition(s,"ObligationCtxt","struct","rustc_trait_selection::traits::engine");
  const traits=definition(s,"ObligationCause","struct","rustc_middle::traits");
  const o=s.find(["Obligation"]);
  need(o?.owner.id==="rustc_infer::traits"&&o.kind==="struct"&&o.name==="Obligation","witness obligation");
  const upcast=definition(o.owner,"Upcast","trait",root.id+"::upcast");
  signature(upcast,"impl<I,T,U> Upcast<I,U> for T where U:UpcastFrom<I,T>,{fn upcast(self,interner:I)->U{U::upcast_from(self,interner)}}");
  signature(query,`query ${name}(def_id:DefId,)->ty::EarlyBinder<'tcx,ty::Binder<'tcx,ty::CoroutineWitnessTypes<TyCtxt<'tcx>>>>{`);
  signature(query,"query mir_coroutine_witnesses(key:DefId)->Option<&'tcx mir::CoroutineLayout<'tcx>>{");
  signature(query,"query param_env(def_id:DefId)->ty::ParamEnv<'tcx>{");
  signature(canonical,"pub struct QueryRegionConstraint<'tcx>{pub constraint:ty::RegionConstraint<'tcx>,pub category:ConstraintCategory<'tcx>,pub visible_for_leak_check:ty::VisibleForLeakCheck,}");
  signature(layout,"pub field_tys:IndexVec<CoroutineSavedLocal,CoroutineSavedTy<'tcx>>,");
  signature(layout,"pub struct CoroutineSavedTy<'tcx>{pub ty:Ty<'tcx>,pub source_info:SourceInfo,pub ignore_for_traits:bool,pub debuginfo_name:Option<Symbol>,}");
  signature(witness,"pub struct CoroutineWitnessTypes<I:Interner>{pub types:I::Tys,pub assumptions:I::RegionAssumptions,}");
  signature(tcx,"pub fn mk_type_list_from_iter<I,T>(self,iter:I)->T::Output where I:Iterator<Item=T>,T:CollectAndApply<Ty<'tcx>,&'tcx List<Ty<'tcx>>>,");
  signature(tcx,"pub fn mk_outlives_from_iter<I,T>(self,iter:I)->T::Output where I:Iterator<Item=T>,");
  signature(tcx,"bound_variable_kinds: pub mk_bound_variable_kinds(ty::BoundVariableKind<'tcx>),");
  signature(root.child("binder"),"pub fn bind(cx:I,value:T)->EarlyBinder<I,T>{");
  signature(root.child("binder"),"pub fn bind_with_vars(value:T,bound_vars:I::BoundVarKinds)->Binder<I,T>{");
  signature(root.child("binder"),"pub enum BoundVariableKind<I:Interner>{Ty(BoundTyKind<I>),Region(BoundRegionKind<I>),");
  signature(root.child("binder"),"pub enum BoundRegionKind<I:Interner>{Anon,");
  signature(root.child("sty"),"pub fn new_bound(interner:I,debruijn:DebruijnIndex,bound_region:BoundRegion<I>)->Self{interner.intern_bound_region(debruijn,bound_region)}");
  signature(visit,"fn has_infer(&self)->bool{self.has_type_flags(TypeFlags::HAS_INFER)}");
  signature(visit,"fn has_escaping_bound_vars(&self)->bool{");
  signature(infer,"fn infer_ctxt(self)->InferCtxtBuilder<'tcx>{");
  signature(infer,"pub fn build(&mut self,typing_mode:TypingMode<'tcx>)->InferCtxt<'tcx>{");
  signature(infer,"pub fn deeply_resolve_via_unification_table<T>(&self,value:T)->T where T:TypeFoldable<TyCtxt<'tcx>>,{");
  const out=infer.child("outlives");
  signature(out,"pub fn take_and_reset_region_constraints(&self)->RegionConstraintData<'tcx>{");
  signature(out?.child("obligations"),"pub fn take_registered_type_outlives_constraints(&self)->Vec<TypeOutlivesConstraint<'tcx>>{");
  signature(out?.child("obligations"),"pub fn take_registered_region_assumptions(&self)->Vec<ty::ArgOutlivesClause<'tcx>>{");
  signature(engine,"pub fn new(infcx:&'a InferCtxt<'tcx>)->Self{");
  signature(engine,"pub fn register_obligations(&self,obligations:impl IntoIterator<Item=PredicateObligation<'tcx>>,){");
  signature(engine,"pub fn evaluate_obligations_error_on_ambiguity(&self)->TraitErrors<E>{");
  need(s.prelude("None"),"witness placeholders");
  const cast=ctx.link(upcast);
  const {ctor}=obligationConstructor(ctx,o,"with_depth",cast);
  const cause=obligationCause(ctx,traits);
  const {folder,inputs}=regionFolder(ctx,checked);
  const id=ctx.typeImport(s,[...def.id.split("::"),"DefId"],true);
  const api=s.id.replaceAll("::","/")+"/@inputs";
  const ops=witnessOperations(ctx,api,checked);
  return ctx.provide(s,"inputs",`import type {Pull} from "@rc2ts/collections";
export {ArrayIter} from "@rc2ts/compat";
export {SliceIter,IntoIter} from "@rc2ts/collections";
import type {DefId} from "${id}";
import type {UpcastFrom} from "${cast}";
import type {ty as fold,TypeFoldable as Foldable,Interner} from "${inputs}";
import type {Constraint} from "${ops.spec}";
import type {VisibleForLeakCheck} from "${ops.inputs}";
import {Obligation} from "${ctor}";
export {Obligation,type DefId};
export {fold_regions} from "${folder}";
export {ObligationCause} from "${cause.spec}";
export {make_query_region_constraints} from "${ops.make}";
export {with_replaced_escaping_bound_vars} from "${ops.replace}";
export type Option<T>=T|null;
export type Vec<T>=T[];
export type Box<T>=T;
type Slot<T,K extends string>=T extends Record<K,infer V>?V:never;
export interface TypeVisitableExt{has_infer():boolean}
export interface GenericArg<T> extends TypeVisitableExt{as_region():Region<T>|null}
type InternedRegion=Interner["Region"];
export interface Region<T> extends InternedRegion{
    into():GenericArg<T>;
    as_var():number;
}
export type Folder<T>=fold.TypeFolder<TyCtxt<T>>;
export interface Ty<T> extends Foldable<TyCtxt<T>,Ty<T>>{
    into():GenericArg<T>;
    has_regions():boolean;
    super_fold_with(folder:Folder<T>):Ty<T>;
}
export namespace ty{
    export type UniverseIndex=number;
    export type List<V>=readonly V[];
    export const List={empty():List<never>{return []}};
    export type BoundVar=number;
    export const BoundVar={
        from_usize(value:number){
            if(!Number.isInteger(value)||value<0||value>${index.max})throw RangeError("bound variable index");
            return value;
        },
    };
    export const BoundRegionKind={Anon:0} as const;
    export type BoundRegionKind=typeof BoundRegionKind.Anon;
    export interface BoundRegion{var:BoundVar;kind:BoundRegionKind}
    export type BoundVariableKind={tag:"Region";kind:BoundRegionKind};
    export const BoundVariableKind={
        Region(kind:BoundRegionKind):BoundVariableKind{return {tag:"Region",kind}},
    };
    export const Region={
        new_bound<T>(cx:TyCtxt<T>,depth:fold.DebruijnIndex,r:BoundRegion){return cx.intern_bound_region(depth,r)},
    };
    export interface CoroutineWitnessTypes<I extends Interner>{
        types:List<I["Ty"]>;
        assumptions:List<I extends TyCtxt<infer T>?ArgOutlivesClause<T>:never>;
    }
    export interface ArgOutlivesClause<T> extends TypeVisitableExt{}
    export interface Binder<T,V>{skip_binder():V;bound_vars():List<BoundVariableKind>}
    export interface EarlyBinder<T,V>{skip_binder():V}
    export type Typeck={tag:"Typeck";defining_opaque_types_and_generators:List<DefId>};
    export const TypingMode={
        Typeck(fields:{defining_opaque_types_and_generators:List<DefId>}):Typeck{
            return {tag:"Typeck",defining_opaque_types_and_generators:fields.defining_opaque_types_and_generators}
        },
    };
    export namespace region_constraint{
        export interface RegionConstraint<I>{is_true():boolean}
    }
}
export interface Origin<T>{to_constraint_category():Slot<T,"Category">}
export interface TypeOutlivesConstraint<T>{sub_region:Region<T>;sup_type:Ty<T>;origin:Origin<T>}
export type Edge<T>=Constraint<T>&{sub:Region<T>;sup:Region<T>};
export interface RegionConstraintData<T>{constraints:readonly (readonly [Edge<T>,Origin<T>])[];verifys:readonly object[]}
export interface RegionConstraint<T>{iter_outlives():Pull<ty.ArgOutlivesClause<T>>}
export interface QueryRegionConstraint<T>{constraint:RegionConstraint<T>;category:Slot<T,"Category">;visible_for_leak_check:VisibleForLeakCheck}
export interface QueryRegionConstraints<T>{
    constraints:QueryRegionConstraint<T>[];
    assumptions:ty.ArgOutlivesClause<T>[];
    solver_constraints:ty.region_constraint.RegionConstraint<TyCtxt<T>>|null;
}
export interface Clauses<T>{
    OutlivesClause(sup:GenericArg<T>,sub:Region<T>):{into():RegionConstraint<T>};
    RegionEqPredicate(sub:Region<T>,sup:Region<T>):{into():RegionConstraint<T>};
}
type ParamEnv={caller_bounds():object};
export interface ObligationCtxt<T>{
    register_obligations(items:Pull<Obligation<T,Slot<T,"Predicate">>>):void;
    evaluate_obligations_error_on_ambiguity():object;
}
export type TypeFoldable<T>=ty.List<Ty<T>>|ty.List<ty.ArgOutlivesClause<T>>;
export type Universes=Vec<Option<ty.UniverseIndex>>;
export interface InferCtxt<T>{
    has_escaping_bound_vars(value:TypeFoldable<T>):boolean;
    readonly BoundVarReplacer:{
        replace_bound_vars<V extends TypeFoldable<T>>(icx:InferCtxt<T>,u:Universes,value:V):{
            value:V;mapped_regions:Slot<T,"Regions">;mapped_types:Slot<T,"Types">;mapped_consts:Slot<T,"Consts">;
        };
    };
    readonly PlaceholderReplacer:{
        replace_placeholders<V extends TypeFoldable<T>>(icx:InferCtxt<T>,r:Slot<T,"Regions">,t:Slot<T,"Types">,c:Slot<T,"Consts">,u:Universes,result:V):V;
    };
    readonly ObligationCtxt:{new:(icx:InferCtxt<T>)=>ObligationCtxt<T>};
    take_registered_type_outlives_constraints():TypeOutlivesConstraint<T>[];
    take_registered_region_assumptions():ty.ArgOutlivesClause<T>[];
    take_and_reset_region_constraints():RegionConstraintData<T>;
    deeply_resolve_via_unification_table(value:QueryRegionConstraint<T>[]):QueryRegionConstraint<T>[];
}
export interface TyCtxtInferExt<T>{infer_ctxt():{build(mode:ty.Typeck):InferCtxt<T>}}
export interface Saved<T>{ty:Ty<T>;ignore_for_traits:boolean}
type SetOf<T>=ty.CoroutineWitnessTypes<TyCtxt<T>>;
export interface TyCtxt<T> extends TyCtxtInferExt<T>,Clauses<T>{
    readonly Region:Region<T>;
    readonly Ty:Ty<T>;
    readonly Const:{has_regions():boolean;super_fold_with(f:Folder<T>):TyCtxt<T>["Const"]};
    readonly Clauses:{has_regions():boolean;super_fold_with(f:Folder<T>):TyCtxt<T>["Clauses"]};
    readonly sess:{opts:{unstable_opts:{higher_ranked_assumptions:boolean}}};
    readonly lifetimes:{re_erased:Region<T>};
    readonly EarlyBinder:{bind(cx:TyCtxt<T>,value:ty.Binder<T,SetOf<T>>):ty.EarlyBinder<T,ty.Binder<T,SetOf<T>>>};
    readonly Binder:{bind_with_vars(value:SetOf<T>,kinds:ty.List<ty.BoundVariableKind>):ty.Binder<T,SetOf<T>>};
    readonly ClauseKind:{WellFormed(value:GenericArg<T>):Slot<T,"ClauseKind">};
    readonly from_clause:UpcastFrom<TyCtxt<T>,Slot<T,"ClauseKind">,Slot<T,"Predicate">>;
    mir_coroutine_witnesses(id:DefId):{field_tys:readonly Saved<T>[]} |null;
    mk_type_list_from_iter(iter:Pull<Ty<T>>):ty.List<Ty<T>>;
    intern_bound_region(depth:fold.DebruijnIndex,r:ty.BoundRegion):Region<T>;
    mk_bound_variable_kinds(kinds:ty.List<ty.BoundVariableKind>):ty.List<ty.BoundVariableKind>;
    mk_outlives_from_iter(iter:Pull<ty.ArgOutlivesClause<T>>):ty.List<ty.ArgOutlivesClause<T>>;
    param_env(id:DefId):ParamEnv;
}
`);
}

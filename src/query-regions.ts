// Source-backed defaults and the emptiness predicate for canonical
// queries. The solver constraint is borrowed and supplies with_spans.
import {bind,read} from "./choice-head";
import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import {decl,members} from "./receiver-types";
import type {RecordIndex,RecordScope} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

function method(s:RecordScope,head:string,body:string){
  for(const {row} of s.source().implementations){
    const open=row.indexOf("{");
    if(bind(row.slice(0,open),head)){
      for(const m of members(row,open))if(bind(m.row,body))return [...row.slice(0,open+1),...m.row,"}"];
    }
  }
  throw SyntaxError("missing implementation "+head);
}

// Not every consumer imports the whole constraint family. Resolve the
// selected symbols in the caller, then check the group's other definitions
// at their original owner just as for a direct import.
type CanonicalName="OriginalQueryValues"|"QueryRegionConstraints"|"QueryRegionConstraint";
export function queryRegions(ctx:RecordIndex,debug:boolean,imports?:readonly CanonicalName[]){
  const s=ctx.scope,id="rustc_middle::infer::canonical";
  const owner=definition(s,"OriginalQueryValues","struct",id);
  function record(name:CanonicalName,source:string){
    definition(imports&&!imports.includes(name)?owner:s,name,"struct",id);
    const d=decl(owner.find([name])!);
    read(d.row.slice(d.start),source);
    return d;
  }
  const original=record("OriginalQueryValues",`struct OriginalQueryValues<'tcx>{
    pub universe_map:SmallVec<[ty::UniverseIndex;4]>,pub var_values:SmallVec<[GenericArg<'tcx>;8]>,
  }`);
  const init=method(owner,"impl<'tcx> Default for OriginalQueryValues<'tcx>",`fn default()->Self{
    let mut universe_map=SmallVec::default();
    universe_map.push(ty::UniverseIndex::ROOT);
    Self{universe_map,var_values:SmallVec::default()}
  }`);
  const constraints=record("QueryRegionConstraints",`struct QueryRegionConstraints<'tcx>{
    pub constraints:Vec<QueryRegionConstraint<'tcx>>,pub assumptions:Vec<ty::ArgOutlivesClause<'tcx>>,
    pub solver_constraints:Option<Box<ir::region_constraint::RegionConstraint<TyCtxt<'tcx>>>>,
  }`);
  need(constraints.attrs.some(a=>a[0]==="derive"&&a.includes("Default")),"constraint default");
  const empty=method(owner,"impl<'tcx> QueryRegionConstraints<'tcx>",`pub fn is_empty(&self)->bool{
    let QueryRegionConstraints{constraints,assumptions,solver_constraints}=self;
    debug_assert!(solver_constraints.as_ref().is_none_or(|c|!c.is_true()));
    constraints.is_empty()&&assumptions.is_empty()&&solver_constraints.is_none()
  }`);
  const constraint=record("QueryRegionConstraint",`struct QueryRegionConstraint<'tcx>{
    pub constraint:ty::RegionConstraint<'tcx>,pub category:ConstraintCategory<'tcx>,
    pub visible_for_leak_check:ty::VisibleForLeakCheck,
  }`);
  const root=definition(owner,"ty::UniverseIndex","struct","rustc_type_ir");
  signature(root,"pub const ROOT:UniverseIndex=UniverseIndex::ZERO;");
  need(root.find(["UniverseIndex"])?.indexType,"index zero");
  const vec=owner.find(["SmallVec"]);
  need(vec?.owner.id==="smallvec"&&vec.kind==="struct"&&vec.owner.registry?.startsWith("smallvec-1.")
    &&["Option","Box","Vec","Default"].every(k=>owner.prelude(k)),"canonical collections");
  definition(owner,"GenericArg","struct","rustc_middle::ty::generic_args");
  definition(owner,"TyCtxt","struct","rustc_middle::ty::context");
  definition(owner,"ConstraintCategory","enum","rustc_middle::mir::query");
  const pred=definition(owner,"ty::RegionConstraint","type","rustc_middle::ty::predicate");
  signature(pred,"pub type RegionConstraint<'tcx>=ir::RegionConstraint<TyCtxt<'tcx>>;");
  const data=definition(owner,"ir::RegionConstraint","enum","rustc_type_ir::predicate");
  signature(data,"pub enum RegionConstraint<I:Interner>{Outlives(OutlivesClause<I,I::GenericArg>),Eq(RegionEqPredicate<I>),}");
  const solver=definition(owner,"ir::region_constraint::RegionConstraint","struct","rustc_type_ir::region_constraint");
  signature(solver,"pub fn with_spans<S:ConstraintSpan>(self,span:S)->RegionConstraint<I,S>");
  signature(solver,"pub fn is_true(&self)->bool");
  const visible=definition(owner,"ty::VisibleForLeakCheck","enum","rustc_type_ir::solve");
  definition(s,"ty::VisibleForLeakCheck","enum",visible.id);
  signature(visible,"pub enum VisibleForLeakCheck{Yes,No,Unreachable,}");
  const leak=ctx.typeImport(s,["ty","VisibleForLeakCheck"]);
  const inputs=ctx.inputs(owner,`import type { VisibleForLeakCheck as Visible } from "${leak}";
export type SmallVec<P extends [unknown,number]> = import("@rc2ts/collections").SmallVec<P>;
export type Vec<T> = T[];
export type Option<T> = T|null;
export type Box<T> = T;
export type Slot<T,K extends string> = T extends Record<K,infer V> ? V : never;
export type TyCtxt<T> = T;
export type GenericArg<T> = Slot<T,"GenericArg">;
export type ConstraintCategory<T> = Slot<T,"ConstraintCategory">;
export namespace ty {
    type UniverseIndex = number;
    type VisibleForLeakCheck = Visible;
    type Region<T> = Slot<T,"Region">;
    type RegionEqPredicate<T> = readonly [Region<T>, Region<T>];
    type ArgOutlivesClause<T> = readonly [GenericArg<T>, Region<T>];
    type RegionConstraint<T> =
        | {tag:"Outlives";predicate:ArgOutlivesClause<T>}
        | {tag:"Eq";predicate:RegionEqPredicate<T>};
}
export namespace ir.region_constraint {
    interface RegionConstraint<I> {
        is_true():boolean;
        with_spans(span:bigint):Spanned<I>;
    }
    type Spanned<I> = Slot<I,"SolverRegionConstraint">;
}
`);
  const rust=["pub use rustc_type_ir as ir;use smallvec::SmallVec;use crate::mir::ConstraintCategory;use crate::ty::{self,GenericArg,TyCtxt};",
    ...original.row,...init,...constraints.row,...empty,...constraint.row].join(" ");
  const ts=`import type { SmallVec, GenericArg, ty, Vec, Option, Box, ir, TyCtxt, ConstraintCategory } from "${inputs}";

export interface OriginalQueryValues<tcx> {
    universe_map: SmallVec<[ty.UniverseIndex, 4]>;
    var_values: SmallVec<[GenericArg<tcx>, 8]>;
}
export const OriginalQueryValues = {
    default<tcx>(): OriginalQueryValues<tcx> {
        let universe_map: ty.UniverseIndex[] = [];
        universe_map.push(0);
        return { universe_map, var_values: [] }
    }
}
export class QueryRegionConstraints<tcx> {
    constraints: Vec<QueryRegionConstraint<tcx>> = [];
    assumptions: Vec<ty.ArgOutlivesClause<tcx>> = [];
    solver_constraints: Option<Box<ir.region_constraint.RegionConstraint<TyCtxt<tcx>>>> = null;
    is_empty() {
        let { constraints, assumptions, solver_constraints } = this;
        if (${debug} && solver_constraints?.is_true()) throw Error();
        return !constraints.length && !assumptions.length && solver_constraints === null;
    }
}
export interface QueryRegionConstraint<tcx> {
    constraint: ty.RegionConstraint<tcx>;
    category: ConstraintCategory<tcx>;
    visible_for_leak_check: ty.VisibleForLeakCheck;
}
`;
  const report=checkSimilarity(owner.id+"::regions",rust,ts);
  return {owner,leak,rust,ts,report,spec:ctx.provide(owner,"regions",ts)};
}

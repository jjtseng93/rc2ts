import {basename} from "node:path";
import {outlives} from "./constraint-edges";
import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import {verifyEvent} from "./linked-schema";
import type {RecordIndex,RecordScope} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

// Resolve the closure inside the placeholder scope and then undo the
// replacement on its result. Placeholder maps are owned by the solver.
function escaping(ctx:RecordIndex,owner:RecordScope,types:string){
  const placer=definition(owner,"BoundVarReplacer","struct","rustc_next_trait_solver::placeholder");
  definition(owner,"PlaceholderReplacer","struct",placer.id);
  signature(placer,`pub fn replace_bound_vars<T: TypeFoldable<I>>(
      infcx: &'a Infcx, universe_indices: &'a mut Vec<Option<ty::UniverseIndex>>, value:T,
  ) -> (T,IndexMap<ty::PlaceholderRegion<I>, ty::BoundRegion<I>>,
      IndexMap<ty::PlaceholderType<I>, ty::BoundTy<I>>,
      IndexMap<ty::PlaceholderConst<I>, ty::BoundConst<I>>,)`);
  signature(placer,`pub fn replace_placeholders<T: TypeFoldable<I>>(
      infcx:&'a Infcx,
      mapped_regions: IndexMap<ty::PlaceholderRegion<I>, ty::BoundRegion<I>>,
      mapped_types: IndexMap<ty::PlaceholderType<I>, ty::BoundTy<I>>,
      mapped_consts: IndexMap<ty::PlaceholderConst<I>, ty::BoundConst<I>>,
      universe_indices: &'a [Option<ty::UniverseIndex>], value:T,
  )->T`);
  const method=`pub fn with_replaced_escaping_bound_vars<
    'a,
    'tcx,
    T: TypeFoldable<TyCtxt<'tcx>>,
    R: TypeFoldable<TyCtxt<'tcx>>,
>(
    infcx: &'a InferCtxt<'tcx>,
    universe_indices: &'a mut Vec<Option<ty::UniverseIndex>>,
    value: T,
    f: impl FnOnce(T) -> R,
) -> R {
    if value.has_escaping_bound_vars() {
        let (value, mapped_regions, mapped_types, mapped_consts) =
            BoundVarReplacer::replace_bound_vars(infcx, universe_indices, value);
        let result = f(value);
        PlaceholderReplacer::replace_placeholders(
            infcx,
            mapped_regions,
            mapped_types,
            mapped_consts,
            universe_indices,
            result,
        )
    } else {
        f(value)
    }
}`;
  signature(owner,method);
  const source=`import type {InferCtxt,Vec,Option,ty,TypeFoldable} from "${types}";

export function with_replaced_escaping_bound_vars<
    tcx,
    T extends TypeFoldable<tcx>,
    R extends TypeFoldable<tcx>,
>(
    infcx:InferCtxt<tcx>,
    universe_indices:Vec<Option<ty.UniverseIndex>>,
    value:T,
    f:(value:T)=>R,
):R{
    if(infcx.has_escaping_bound_vars(value)){
        let {value:$value,mapped_regions,mapped_types,mapped_consts}=
            infcx.BoundVarReplacer.replace_bound_vars(infcx,universe_indices,value);
        let result=f($value);
        return infcx.PlaceholderReplacer.replace_placeholders(
            infcx,
            mapped_regions,
            mapped_types,
            mapped_consts,
            universe_indices,
            result,
        )
    }else{
        return f(value)
    }
}
`;
  checkSimilarity(owner.id+"::with_replaced_escaping_bound_vars",method,source);
  return ctx.provide(owner,"replaced",source);
}

function collected(ctx:RecordIndex,owner:RecordScope,types:string,checked:boolean){
  const infer=definition(owner,"TypeOutlivesConstraint","struct","rustc_infer::infer");
  const edges=definition(owner,"RegionConstraintData","struct",infer.id+"::region_constraints");
  definition(owner,"ConstraintKind","enum",edges.id);
  const {spec,inputs,kinds}=outlives(ctx,edges);
  need(kinds.join(" ")==="VarSubVar RegSubVar VarSubReg RegSubReg VarEqVar VarEqReg RegEqReg","region constraint cases");
  signature(infer,"pub fn to_constraint_category(&self)->ConstraintCategory<'tcx>{");
  signature(infer,"pub struct TypeOutlivesConstraint<'tcx>{pub sub_region:ty::Region<'tcx>,pub sup_type:Ty<'tcx>,pub origin:SubregionOrigin<'tcx>,}");
  signature(edges,"pub struct RegionConstraintData<'tcx>{pub constraints:Vec<(Constraint<'tcx>,SubregionOrigin<'tcx>)>,pub verifys:Vec<Verify<'tcx>>,}");
  verifyEvent(owner,"debug",["?","constraints"]);
  const method=`pub fn make_query_region_constraints<'tcx>(
    type_outlives_constraints: Vec<TypeOutlivesConstraint<'tcx>>,
    region_constraints: &RegionConstraintData<'tcx>,
    assumptions: Vec<ty::ArgOutlivesClause<'tcx>>,
    solver_constraints: Option<Box<ty::region_constraint::RegionConstraint<TyCtxt<'tcx>>>>,
) -> QueryRegionConstraints<'tcx> {
    let RegionConstraintData { constraints, verifys } = region_constraints;
    assert!(verifys.is_empty());
    debug!(?constraints);
    let constraints: Vec<QueryRegionConstraint<'tcx>> = constraints
        .iter()
        .map(|(c, origin)| match c.kind {
            ConstraintKind::VarSubVar
            | ConstraintKind::RegSubVar
            | ConstraintKind::VarSubReg
            | ConstraintKind::RegSubReg => {
                let constraint = ty::OutlivesClause(c.sup.into(), c.sub).into();
                QueryRegionConstraint {
                    constraint,
                    category: origin.to_constraint_category(),
                    visible_for_leak_check: c.visible_for_leak_check,
                }
            }
            ConstraintKind::VarEqVar | ConstraintKind::VarEqReg | ConstraintKind::RegEqReg => {
                let constraint = ty::RegionEqPredicate(c.sub, c.sup).into();
                QueryRegionConstraint {
                    constraint,
                    category: origin.to_constraint_category(),
                    visible_for_leak_check: c.visible_for_leak_check,
                }
            }
        })
        .chain(type_outlives_constraints.into_iter().map(
            |TypeOutlivesConstraint { sub_region, sup_type, origin }| {
                QueryRegionConstraint {
                    constraint: ty::OutlivesClause(sup_type.into(), sub_region).into(),
                    category: origin.to_constraint_category(),
                    visible_for_leak_check: ty::VisibleForLeakCheck::Unreachable,
                }
            },
        ))
        .collect();
    debug_assert!(solver_constraints.as_ref().is_none_or(|c| !c.is_true()));
    QueryRegionConstraints { constraints, assumptions, solver_constraints }
}`;
  signature(owner,method);
  ctx.provide(owner,"constraints.inputs",`export type {Vec,Option,Box,TypeOutlivesConstraint,RegionConstraintData,ty,TyCtxt,QueryRegionConstraints,QueryRegionConstraint,Clauses} from "${types}";
export {debug} from "@rc2ts/host";
export {assert,debug_assert} from "@rc2ts/compat";
export {ConstraintKind} from "${spec}";
export {VisibleForLeakCheck} from "${inputs}";
`);
  const source=`import {Vec,Option,Box,TypeOutlivesConstraint,RegionConstraintData,ty,TyCtxt,QueryRegionConstraints,
    QueryRegionConstraint,Clauses,debug,debug_assert,assert,ConstraintKind,VisibleForLeakCheck} from "./${basename(owner.file,".rs")}.constraints.inputs";

export function make_query_region_constraints<tcx>(
    type_outlives_constraints:Vec<TypeOutlivesConstraint<tcx>>,
    region_constraints:RegionConstraintData<tcx>,
    assumptions:Vec<ty.ArgOutlivesClause<tcx>>,
    solver_constraints:Option<Box<ty.region_constraint.RegionConstraint<TyCtxt<tcx>>>>,
    cx:Clauses<tcx>,
):QueryRegionConstraints<tcx>{
    let {constraints,verifys}=region_constraints;

    assert(!verifys.length,"verifys");

    debug({constraints:"?"},"")?.(constraints);

    let $constraints:Vec<QueryRegionConstraint<tcx>>=[];
    for(const [c,origin] of constraints){
        switch(c.kind){
            case ConstraintKind.VarSubVar:
            case ConstraintKind.RegSubVar:
            case ConstraintKind.VarSubReg:
            case ConstraintKind.RegSubReg:{
                // Swap regions because we are going from sub (<=) to outlives (>=).
                let constraint=cx.OutlivesClause(c.sup.into(),c.sub).into();
                $constraints.push({
                    constraint,
                    category:origin.to_constraint_category(),
                    visible_for_leak_check:c.visible_for_leak_check,
                });
                break;
            }
            case ConstraintKind.VarEqVar:
            case ConstraintKind.VarEqReg:
            case ConstraintKind.RegEqReg:{
                let constraint=cx.RegionEqPredicate(c.sub,c.sup).into();
                $constraints.push({
                    constraint,
                    category:origin.to_constraint_category(),
                    visible_for_leak_check:c.visible_for_leak_check,
                });
                break;
            }
        }
    }
    for(const {sub_region,sup_type,origin} of type_outlives_constraints){
        $constraints.push({
            constraint:cx.OutlivesClause(sup_type.into(),sub_region).into(),
            category:origin.to_constraint_category(),
            // We don't do leak checks for type outlives
            visible_for_leak_check:VisibleForLeakCheck.Unreachable,
        });
    }

${checked?"    debug_assert(solver_constraints===null||!solver_constraints.is_true());":""}
    return {constraints:$constraints,assumptions,solver_constraints}
}
`;
  checkSimilarity(owner.id+"::make_query_region_constraints",method,source);
  return {make:ctx.provide(owner,"constraints",source),spec,inputs};
}

export function witnessOperations(ctx:RecordIndex,types:string,checked:boolean){
  const make=definition(ctx.scope,"make_query_region_constraints","fn","rustc_infer::infer::canonical::query_response");
  const replace=definition(ctx.scope,"with_replaced_escaping_bound_vars","fn","rustc_trait_selection::traits::util");
  return {replace:escaping(ctx,replace,types),...collected(ctx,make,types,checked)};
}

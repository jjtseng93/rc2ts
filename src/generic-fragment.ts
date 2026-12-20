import {projection,select,upstream,writeFragments} from "./projection";

// Only normal, invariant (fully resolved) types are used at these call sites.
// Each range must still exist, in order, in the vendored compiler.
async function project(file:string,ranges:string[],ts:string){
  return projection(file,select(await upstream(file),...ranges),[ts]);
}

export async function genericFragments(){
  return [
    await project("rustc_infer/src/infer/type_variable",[
      "impl<'tcx> TypeVariableTable<'_, 'tcx> {","fn var_origin(&self, vid: ty::TyVid) -> TypeVariableOrigin { self.storage.values[vid].origin }",
      "fn equate(&mut self, a: ty::TyVid, b: ty::TyVid) { debug_assert!(self.probe(a).is_unknown()); debug_assert!(self.probe(b).is_unknown()); self.eq_relations().union(a, b);",
      "fn instantiate(&mut self, vid: ty::TyVid, ty: Ty<'tcx>) { let vid = self.root_var(vid); debug_assert!(!ty.is_ty_var(), \"instantiating ty var with var: {vid:?} {ty:?}\"); debug_assert!(self.probe(vid).is_unknown());",
      "self.eq_relations().union_value(vid, TypeVariableValue::Known { value: ty }); }",
      "fn new_var(&mut self, universe: ty::UniverseIndex, origin: TypeVariableOrigin,) -> ty::TyVid { let eq_key = self.eq_relations().new_key(TypeVariableValue::Unknown { universe });",
      "let index = self.storage.values.push(TypeVariableData { origin }); debug_assert_eq!(eq_key.vid, index);","index }",
      "fn num_vars(&self) -> usize { self.storage.values.len() }",
      "fn root_var(&mut self, vid: ty::TyVid) -> ty::TyVid { self.eq_relations().find(vid).vid }",
      "fn probe(&mut self, vid: ty::TyVid) -> TypeVariableValue<'tcx> { self.inlined_probe(vid) }",
      "fn inlined_probe(&mut self, vid: ty::TyVid) -> TypeVariableValue<'tcx> { self.eq_relations().inlined_probe_value(vid) }",
      "fn eq_relations","self.storage.eq_relations"
    ],`import { Ty, TyVid, TypeVariableStorage, TypeVariableValue, debug_assert } from "../../../../src/generic-types";

export class TypeVariableTable {
    storage = new TypeVariableStorage();
    var_origin(vid: TyVid) { return this.storage.values.get(vid).origin; }
    equate(a: TyVid, b: TyVid) {
        let self = this;
        debug_assert(self.probe(a).is_unknown());
        debug_assert(self.probe(b).is_unknown());
        self.eq_relations().union(a, b);
    }
    instantiate(vid: TyVid, ty: Ty) {
        let self = this;
        vid = self.root_var(vid);
        debug_assert(!ty.is_ty_var(), "instantiating ty var with var: {vid:?} {ty:?}");
        debug_assert(self.probe(vid).is_unknown());
        self.eq_relations().union_value(vid, TypeVariableValue.Known({ value: ty }));
    }
    new_var(universe: number, origin: string) {
        let self = this;
        let eq_key = self.eq_relations().new_key(TypeVariableValue.Unknown({ universe }));
        let index = self.storage.values.push({ origin }) - 1;
        debug_assert(eq_key.vid === index);
        return index;
    }
    num_vars() { let self = this; return self.storage.values.length; }
    root_var(vid: TyVid) { let self = this; return self.eq_relations().find(vid).vid; }
    probe(vid: TyVid) { let self = this; return self.inlined_probe(vid); }
    inlined_probe(vid: TyVid) { let self = this; return self.eq_relations().inlined_probe_value(vid); }
    eq_relations() { let self = this; return self.storage.eq_relations; }
}`),
    await project("rustc_type_ir/src/relate",[
      "pub fn relate_args_invariantly","relation: &mut R, a_arg: I::GenericArgs, b_arg: I::GenericArgs,",
      "relation.cx().mk_args_from_iter(iter::zip(a_arg.iter(), b_arg.iter()).map(|(a, b)| { relation.relate_with_variance(ty::Invariant, VarianceDiagInfo::default(), a, b) })) }",
      "pub fn relate_args_with_variances","relation: &mut R, variances: I::VariancesOf, a_args: I::GenericArgs, b_args: I::GenericArgs,",
      "let cx = relation.cx(); let args = iter::zip(a_args.iter(), b_args.iter()).enumerate().map(|(i, (a, b))| { let variance = variances.get(i).unwrap(); relation.relate_with_variance(variance, VarianceDiagInfo::None, a, b) }); cx.mk_args_from_iter(args)",
      "relation: &mut R, a: ty::FnSig<I>, b: ty::FnSig<I>,",
      "let cx = relation.cx(); if a.c_variadic() != b.c_variadic() { return Err(TypeError::VariadicMismatch(ExpectedFound::new(a.c_variadic(), b.c_variadic(),))); } if a.safety() != b.safety() { return Err(TypeError::SafetyMismatch(ExpectedFound::new(a.safety(), b.safety()))); } if a.abi() != b.abi() { return Err(TypeError::AbiMismatch(ExpectedFound::new(a.abi(), b.abi()))); }; if a.splatted() != b.splatted() { return Err(TypeError::SplatMismatch(ExpectedFound::new(a.splatted(), b.splatted()))); }",
      "let a_inputs = a.inputs(); let b_inputs = b.inputs(); if a_inputs.len() != b_inputs.len() { return Err(TypeError::ArgCount); } let inputs_and_output = iter::zip(a_inputs.iter(), b_inputs.iter()).map(|(a,b)| ((a,b),false)).chain(iter::once(((a.output(), b.output()),true))).map(|((a,b),is_output)| { if is_output { relation.relate(a,b) } else { relation.relate_with_variance(ty::Contravariant, VarianceDiagInfo::default(),a,b,) } })",
      "Ok(ty::FnSig { inputs_and_output: cx.mk_type_list_from_iter(inputs_and_output)?, fn_sig_kind: a.fn_sig_kind, })",
      "pub fn structurally_relate_tys","relation: &mut R, a: I::Ty, b: I::Ty,","let cx = relation.cx(); match (a.kind(), b.kind()) { (ty::Infer(_), _) | (_, ty::Infer(_)) => { panic!(\"var types encountered in structurally_relate_tys\") }",
      "if a == b => { Ok(a) }",
      "(ty::Adt(a_def, a_args), ty::Adt(b_def, b_args)) if a_def == b_def => { if a_args.is_empty() { Ok(a) } else { relation.relate_ty_args(a, b, a_def.def_id().into(), a_args, b_args, |args| { Ty::new_adt(cx, a_def, args) }) } }",
      "(ty::Array(a_t, sz_a), ty::Array(b_t, sz_b)) => { let t = relation.relate(a_t, b_t)?; match relation.relate(sz_a, sz_b) { Ok(sz) => Ok(Ty::new_array_with_const_len(cx, t, sz)),",
      "_ => Err(TypeError::Sorts(ExpectedFound::new(a, b))),"
    ],`import { Ty, TypeRelation, FnSig, iter, Contravariant, Invariant, VarianceDiagInfo, ExpectedFound } from "../../../src/generic-types";

export function relate_args_invariantly(relation: TypeRelation, a_arg: Ty[], b_arg: Ty[]) {
    return relation.cx().mk_args_from_iter(iter.zip(a_arg, b_arg).map(([a, b]) => {
        return relation.relate_with_variance(Invariant, VarianceDiagInfo.default(), a, b);
    }));
}

export function relate_args_with_variances(relation: TypeRelation, variances: number[], a_args: Ty[], b_args: Ty[]) {
    let cx = relation.cx();
    let args = iter.zip(a_args, b_args).map(([a, b], i) => {
        let variance = variances.at(i)!;
        return relation.relate_with_variance(variance, VarianceDiagInfo.None, a, b);
    });
    return cx.mk_args_from_iter(args);
}

export function relate(relation: TypeRelation, a: FnSig, b: FnSig) {
    let cx = relation.cx();
    if (a.c_variadic() !== b.c_variadic()) {
        throw TypeError("VariadicMismatch " + ExpectedFound.new(a.c_variadic(), b.c_variadic()));
    }
    if (a.safety() !== b.safety()) {
        throw TypeError("SafetyMismatch " + ExpectedFound.new(a.safety(), b.safety()));
    }
    if (a.abi() !== b.abi()) {
        throw TypeError("AbiMismatch " + ExpectedFound.new(a.abi(), b.abi()));
    }
    if (a.splatted() !== b.splatted()) {
        throw TypeError("SplatMismatch " + ExpectedFound.new(a.splatted(), b.splatted()));
    }
    let a_inputs = a.inputs();
    let b_inputs = b.inputs();
    if (a_inputs.length !== b_inputs.length) throw TypeError("E0061 ArgCount");
    let inputs_and_output = iter.zip(a_inputs, b_inputs)
        .map(([a, b]) => [[a, b], false] as [[Ty, Ty], boolean])
        .concat([[[a.output(), b.output()], true]])
        .map(([[a, b], is_output]) => {
            if (is_output) {
                return relation.relate(a, b);
            } else {
                return relation.relate_with_variance(Contravariant, VarianceDiagInfo.default(), a, b);
            }
        });
    return new FnSig(cx.mk_type_list_from_iter(inputs_and_output), a.fn_sig_kind);
}

export function structurally_relate_tys(relation: TypeRelation, a: Ty, b: Ty): Ty {
    let cx = relation.cx();
    if (a.is_ty_var() || b.is_ty_var()) throw Error("var types encountered in structurally_relate_tys");
    if (a === b) return a;
    let a_def=a.identText,b_def=b.identText,a_args=a.args,b_args=b.args;
    if (a_def === b_def && !a.is_array()) {
        if (!a_args.length && !b_args.length) return a;
        return relation.relate_ty_args(a, b, a_def, a_args, b_args, args => {
            return Ty.new_adt(cx, a_def, args);
        });
    }
    if (a.is_array() && b.is_array()) {
        let [a_t, sz_a] = a_args, [b_t, sz_b] = b_args;
        let t = relation.relate(a_t, b_t);
        let sz = relation.relate(sz_a, sz_b);
        return Ty.new_array_with_const_len(cx, t, sz);
    }
    throw TypeError(ExpectedFound.new(a, b));
}`),
    await project("rustc_hir_analysis/src/hir_ty_lowering/generics",[
      "fn check_generic_arg_count","seg: &hir::PathSegment<'_>, gen_params: &ty::Generics,","has_self: bool,",
      "let gen_args = seg.args(); let default_counts = gen_params.own_defaults(); let param_counts = gen_params.own_counts();",
      "let synth_type_param_count = gen_params","let arg_const_param_count = gen_params.own_arg_pos_consts().count(); let named_type_param_count = param_counts.types - has_self as usize - synth_type_param_count; let named_const_param_count = param_counts.consts - arg_const_param_count;",
      "let mut check_types_and_consts = |expected_min, expected_max, expected_max_with_synth, provided, params_offset, args_offset| {",
      "if (expected_min..=expected_max).contains(&provided) { return Ok(()); } let num_default_params = expected_max - expected_min;",
      "if provided > expected_max {","let num_redundant_args = provided - expected_max;",
      "let synth_provided = provided <= expected_max_with_synth;","GenericArgsInfo::ExcessTypesOrConsts { num_redundant_args, num_default_params, args_offset,",
      "let num_missing_args = expected_max - provided; GenericArgsInfo::MissingTypesOrConsts { num_missing_args, num_default_params, args_offset, }",
      "let args_correct = { let expected_min = if seg.infer_args { 0 } else { named_const_param_count + named_type_param_count - default_counts.types - default_counts.consts };",
      "let provided = gen_args.num_generic_params(); check_types_and_consts(expected_min, named_const_param_count + named_type_param_count, named_const_param_count + named_type_param_count + synth_type_param_count, provided, param_counts.lifetimes + has_self as usize, gen_args.num_lifetime_args(), )"
    ],`import { PathSegment, Generics, GenericArgsInfo } from "../../../../src/generic-types";

export function check_generic_arg_count(seg: PathSegment, gen_params: Generics, has_self = false) {
    let gen_args = seg.args();
    let default_counts = gen_params.own_defaults();
    let param_counts = gen_params.own_counts();
    let synth_type_param_count = gen_params.synthetic;
    let arg_const_param_count = gen_params.own_arg_pos_consts().length;
    let named_type_param_count = param_counts.types - Number(has_self) - synth_type_param_count;
    let named_const_param_count = param_counts.consts - arg_const_param_count;
    let check_types_and_consts = (expected_min: number, expected_max: number, expected_max_with_synth: number, provided: number, params_offset: number, args_offset: number) => {
        if (expected_min <= provided && provided <= expected_max) return;
        let num_default_params = expected_max - expected_min;
        if (provided > expected_max) {
            let num_redundant_args = provided - expected_max;
            let synth_provided = provided <= expected_max_with_synth;
            throw GenericArgsInfo.ExcessTypesOrConsts({ num_redundant_args, num_default_params, args_offset, synth_provided });
        }
        let num_missing_args = expected_max - provided;
        throw GenericArgsInfo.MissingTypesOrConsts({ num_missing_args, num_default_params, args_offset });
    };
    let expected_min = seg.infer_args ? 0 :
        named_const_param_count + named_type_param_count - default_counts.types - default_counts.consts;
    let provided = gen_args.num_generic_params();
    return check_types_and_consts(
        expected_min,
        named_const_param_count + named_type_param_count,
        named_const_param_count + named_type_param_count + synth_type_param_count,
        provided,
        param_counts.lifetimes + Number(has_self),
        gen_args.num_lifetime_args(),
    );
}`),
    await project("rustc_hir_typeck/src/fn_ctxt/_impl",[
      "fn inferred_kind","preceding_args: &[ty::GenericArg<'tcx>], param: &ty::GenericParamDef, infer_args: bool,","let tcx = self.fcx.tcx();",
      "if !infer_args && let Some(default) = param.default_value(tcx) { return default.instantiate(tcx, preceding_args).skip_norm_wip(); } self.fcx.var_for_def(self.span, param)",
      "self.add_required_obligations_for_hir(span, def_id, args, hir_id); let ty = tcx.type_of(def_id);",
      "let ty_instantiated = self.normalize(span, ty.instantiate(tcx, args));",
      "fn add_required_obligations_for_hir(&self, span: Span, def_id: DefId, args: GenericArgs<'tcx>, hir_id: HirId,) { self.add_required_obligations_with_code(span, def_id, args, |idx, span| { ObligationCauseCode::WhereClauseInExpr(def_id, span, hir_id, idx) }) }",
      "fn add_required_obligations_with_code(&self, span: Span, def_id: DefId, args: GenericArgs<'tcx>, code: impl Fn(usize, Span) -> ObligationCauseCode<'tcx>,) { let param_env = self.param_env; let bounds = self.tcx.clauses_of(def_id).instantiate(self.tcx, args); for obligation in traits::predicates_for_generics( |idx, clause_span| self.cause(span, code(idx, clause_span)), |clause| self.normalize(span, clause), param_env, bounds, ) { self.register_predicate(obligation); } }"
    ],`import { GenericParamDef, Ty, FnCtxt, ObligationCauseCode, traits } from "../../../../src/generic-types";

export function inferred_kind(self: FnCtxt, preceding_args: Ty[], param: GenericParamDef, infer_args: boolean) {
    let tcx = self.fcx.tcx;
    if (!infer_args) {
        let value = param.default_value(tcx);
        if (value) return value.instantiate(tcx, preceding_args);
    }
    return self.fcx.var_for_def(self.span, param);
}

export function instantiate_value_path(self: FnCtxt, span: string, def_id: string, args: Ty[], hir_id: string) {
    let tcx = self.tcx;
    add_required_obligations_for_hir(self, span, def_id, args, hir_id);
    let ty = tcx.type_of(def_id);
    let ty_instantiated = self.normalize(span, ty.instantiate(tcx, args));
    return ty_instantiated;
}

export function add_required_obligations_for_hir(self: FnCtxt, span: string, def_id: string, args: Ty[], hir_id: string) {
    add_required_obligations_with_code(self, span, def_id, args, (idx, span) => {
        return ObligationCauseCode.WhereClauseInExpr(def_id, span, hir_id, idx);
    });
}

function add_required_obligations_with_code(self: FnCtxt, span: string, def_id: string, args: Ty[], code: (idx: number, span: string) => string) {
    let param_env = self.param_env;
    let bounds = self.tcx.clauses_of(def_id).instantiate(self.tcx, args);
    traits.predicates_for_generics(
        (idx, clause_span) => self.cause(span, code(idx, clause_span)),
        clause => self.normalize(span, clause),
        param_env, bounds,
    ).forEach(obligation => {
        self.register_predicate(obligation);
    });
}`),
    await project("rustc_next_trait_solver/src/solve/assembly/mod",[
      "fn assemble_impl_candidates","goal: Goal<I, G>, candidates: &mut Vec<Candidate<I>>,",
      "let cx = self.cx(); let goal_trait_ref = goal.predicate.trait_ref(cx); cx.for_each_impl_reject_via_simplified_and_ground_self_ty( goal_trait_ref, |impl_def_id| -> Result<_, _> { let impl_trait_ref = cx.impl_trait_ref(impl_def_id); if !DeepRejectCtxt::relate_rigid_infer(cx).args_may_unify(goal_trait_ref.args, impl_trait_ref.skip_binder().args) { return Ok(()); } if cx.impl_is_default(impl_def_id) { return Ok(()); } match G::consider_impl_candidate(self, goal, goal_trait_ref, impl_def_id, |ecx| { ecx.evaluate_added_goals_and_make_canonical_response(Certainty::Yes) })","Ok(candidate) => candidates.push(candidate),"
    ],`import { EvalCtxt, Goal, Candidate, DeepRejectCtxt, G, Certainty } from "../../../../../src/solver";

export function assemble_impl_candidates(self: EvalCtxt, goal: Goal, candidates: Candidate[]) {
    let cx = self.cx();
    let goal_trait_ref = goal.predicate.trait_ref(cx);
    cx.for_each_impl_reject_via_simplified_and_ground_self_ty(
        goal_trait_ref, impl_def_id => {
            let impl_trait_ref = cx.impl_trait_ref(impl_def_id);
            if (!DeepRejectCtxt.relate_rigid_infer(cx)
                .args_may_unify(goal_trait_ref.args, impl_trait_ref.skip_binder().args)) {
                return;
            }
            if (cx.impl_is_default(impl_def_id)) return;
            let candidate = G.consider_impl_candidate(self, goal, goal_trait_ref, impl_def_id, ecx => {
                return ecx.evaluate_added_goals_and_make_canonical_response(Certainty.Yes);
            });
            if (candidate) candidates.push(candidate);
        },
    );
}`),
    await project("rustc_trait_selection/src/solve/select",[
      "fn select_in_new_trait_solver","obligation: &PolyTraitObligation<'tcx>,","self.visit_proof_tree(Goal::new(self.tcx, obligation.param_env, obligation.predicate), &mut Select { span: obligation.cause.span }, ).break_value().unwrap()",
      "struct Select { span: Span, }",
      "fn visit_goal","let mut candidates = goal.candidates(); candidates.retain(|cand| cand.result().is_ok()); if candidates.is_empty() { return ControlFlow::Break(Err(SelectionError::Unimplemented)); } if candidates.len() == 1 { return ControlFlow::Break(Ok(to_selection(self.span, candidates.into_iter().next().unwrap(), ))); }",
      "let mut i = 0; while i < candidates.len() { let should_drop_i = (0..candidates.len()).filter(|&j| i != j).any(|j| candidate_should_be_dropped_in_favor_of(&candidates[i], &candidates[j])); if should_drop_i { candidates.swap_remove(i); } else { i += 1; if i > 1 { return ControlFlow::Break(Ok(None)); } } } ControlFlow::Break(Ok(to_selection(self.span, candidates.into_iter().next().unwrap())))",
      "fn candidate_should_be_dropped_in_favor_of","victim: &inspect::InspectCandidate<'_, 'tcx>, other: &inspect::InspectCandidate<'_, 'tcx>,",
      "victim.kind()","other.kind()","(CandidateSource::Impl(victim_def_id), CandidateSource::Impl(other_def_id)) => { victim.goal().infcx().tcx.specializes((other_def_id, victim_def_id)) }","_ => false,"
    ],`import { Goal, Candidate, SelectionError, to_selection, ControlFlow, Ok, Err, Obligation, EvalCtxt } from "../../../../src/solver";

export function select_in_new_trait_solver(self: EvalCtxt, obligation: Obligation) {
    return self.visit_proof_tree(
        Goal.new(self.tcx, obligation.param_env, obligation.predicate),
        new Select(obligation.cause.span),
    ).break_value().unwrap();
}

export class Select {
    constructor(public span: string) {}
    visit_goal(goal: Goal) {
        let self = this;
        let candidates = goal.candidates();
        candidates.retain(cand => cand.result().is_ok());
        if (candidates.is_empty()) {
            return ControlFlow.Break(Err(SelectionError.Unimplemented(self.span, goal)));
        }
        if (candidates.len() === 1) {
            return ControlFlow.Break(Ok(to_selection(self.span, candidates.into_iter().next().unwrap())));
        }
        let i = 0;
        while (i < candidates.len()) {
            let should_drop_i = false;
            for (let j=0; j<candidates.len(); j++) {
                if (i !== j && candidate_should_be_dropped_in_favor_of(candidates.get(i), candidates.get(j))) should_drop_i = true;
            }
            if (should_drop_i) {
                candidates.swap_remove(i);
            } else {
                i += 1;
                if (i > 1) return ControlFlow.Break(Ok(null));
            }
        }
        return ControlFlow.Break(Ok(to_selection(self.span, candidates.into_iter().next().unwrap())));
    }
}

function candidate_should_be_dropped_in_favor_of(victim: Candidate, other: Candidate) {
    let victim_def_id = victim.kind();
    let other_def_id = other.kind();
    if (victim_def_id !== other_def_id) {
        return victim.goal().infcx().tcx.specializes(other_def_id, victim_def_id);
    }
    return false;
}`),
    await project("rustc_monomorphize/src/collector",[
      "fn collect_items_root","tcx: TyCtxt<'tcx>, starting_item: Spanned<MonoItem<'tcx>>, state: &SharedState<'tcx>, recursion_limit: Limit,",
      "if !state.visited.lock().insert(starting_item.node) { return; } let mut recursion_depths = DefIdMap::default(); collect_items_rec(tcx, starting_item, state, &mut recursion_depths, recursion_limit, CollectionMode::UsedItems, );",
      "fn collect_items_rec","tcx: TyCtxt<'tcx>, starting_item: Spanned<MonoItem<'tcx>>, state: &SharedState<'tcx>, recursion_depths: &mut DefIdMap<usize>, recursion_limit: Limit, mode: CollectionMode,",
      "let mut used_items = MonoItems::new();","let recursion_depth_reset;","match starting_item.node","MonoItem::Fn(instance) => {",
      "recursion_depth_reset = Some(check_recursion_limit(tcx, instance, starting_item.span, recursion_depths, recursion_limit, )); let Ok((used, mentioned)) = tcx.items_of_instance((instance, mode))",
      "used_items.extend(used.into_iter().copied());","if mode == CollectionMode::UsedItems { state.usage_map.lock().record_used(starting_item.node, &used_items); }",
      "if mode == CollectionMode::UsedItems { used_items.items.retain(|k, _| visited.get_mut_or_init(|| state.visited.lock()).insert(*k)); }",
      "for used_item in used_items { collect_items_rec(tcx, used_item, state, recursion_depths, recursion_limit, CollectionMode::UsedItems, ); }",
      "if let Some((def_id, depth)) = recursion_depth_reset { recursion_depths.insert(def_id, depth); }",
      "fn check_recursion_limit","tcx: TyCtxt<'tcx>, instance: Instance<'tcx>, span: Span, recursion_depths: &mut DefIdMap<usize>, recursion_limit: Limit,",
      "let def_id = instance.def_id(); let recursion_depth = recursion_depths.get(&def_id).cloned().unwrap_or(0);",
      "let adjusted_recursion_depth =","recursion_depth };","if !recursion_limit.value_within_limit(adjusted_recursion_depth) {",
      "let def_path_str = tcx.def_path_str(def_id);","recursion_depths.insert(def_id, recursion_depth + 1); (def_id, recursion_depth)"
    ],`import { TyCtxt, MonoItem, SharedState, Limit, CollectionMode } from "../../../src/mono";

export function collect_items_root(tcx: TyCtxt, starting_item: MonoItem, state: SharedState, recursion_limit: Limit) {
    if (!state.visited.insert(starting_item.node)) return;
    let recursion_depths = new Map<string, number>();
    collect_items_rec(tcx, starting_item, state, recursion_depths, recursion_limit, CollectionMode.UsedItems);
}

function collect_items_rec(tcx: TyCtxt, starting_item: MonoItem, state: SharedState, recursion_depths: Map<string, number>, recursion_limit: Limit, mode: CollectionMode) {
    let used_items: MonoItem[] = [];
    let instance = starting_item.node;
    let recursion_depth_reset = check_recursion_limit(tcx, instance, starting_item.span, recursion_depths, recursion_limit);
    let used = tcx.items_of_instance(instance, mode);
    for (let item of used) used_items.push(item);
    if (mode === CollectionMode.UsedItems) {
        state.usage_map.set(starting_item.node, used_items);
    }
    if (mode === CollectionMode.UsedItems) {
        let retained: MonoItem[] = [];
        for (let k of used_items) if (state.visited.insert(k.node)) retained.push(k);
        used_items = retained;
    }
    for (let i=0; i<used_items.length; i++) {
        let used_item = used_items[i];
        collect_items_rec(tcx, used_item, state, recursion_depths, recursion_limit, CollectionMode.UsedItems);
    }
    let [def_id, depth] = recursion_depth_reset;
    recursion_depths.set(def_id, depth);
}

function check_recursion_limit(tcx: TyCtxt, instance: string, span: string, recursion_depths: Map<string, number>, recursion_limit: Limit): [string, number] {
    let def_id = tcx.def_id(instance);
    let recursion_depth = Number(recursion_depths.get(def_id) ?? 0);
    let adjusted_recursion_depth = recursion_depth;
    if (!recursion_limit.value_within_limit(adjusted_recursion_depth)) {
        let def_path_str = tcx.def_path_str(def_id);
        throw Error("recursion limit " + def_path_str + " at " + span);
    }
    recursion_depths.set(def_id, recursion_depth + 1);
    return [def_id, recursion_depth];
}`),
    await project("rustc_hir_typeck/src/upvar",[
      "fn init_capture_kind_for_place","place: &Place<'tcx>, capture_clause: hir::CaptureBy, ) -> ty::UpvarCapture { match capture_clause {",
      "hir::CaptureBy::Value { .. } if !place.deref_tys().any(Ty::is_ref) => { ty::UpvarCapture::ByValue } hir::CaptureBy::Use { .. } if !place.deref_tys().any(Ty::is_ref) => { ty::UpvarCapture::ByUse } hir::CaptureBy::Value { .. } | hir::CaptureBy::Use { .. } | hir::CaptureBy::Ref => { ty::UpvarCapture::ByRef(BorrowKind::Immutable) }",
      "fn determine_capture_info(capture_info_a: ty::CaptureInfo, capture_info_b: ty::CaptureInfo,) -> ty::CaptureInfo { match capture_info_a.capture_kind.partial_cmp(&capture_info_b.capture_kind) { Some(cmp::Ordering::Equal) => { match (capture_info_a.capture_kind_expr_id, capture_info_b.capture_kind_expr_id) { (Some(_), _) | (None, None) => capture_info_a, (None, Some(_)) => capture_info_b, } } Some(cmp::Ordering::Greater) => capture_info_a, Some(cmp::Ordering::Less) => capture_info_b, None => bug!(\"Same capture can't be ByUse and ByValue at the same time\"),"
    ],`import * as ty from "../../../src/captures";

export function init_capture_kind_for_place(place: ty.Place, capture_clause: ty.CaptureBy): ty.UpvarCapture {
    switch (capture_clause) {
        case ty.CaptureBy.Value:
            if (!place.deref_tys().any_is_ref()) return ty.UpvarCapture.ByValue;
            break;
        case ty.CaptureBy.Use:
            if (!place.deref_tys().any_is_ref()) return ty.UpvarCapture.ByUse;
            break;
    }
    return ty.UpvarCapture.ByRef(ty.BorrowKind.Immutable);
}

export function determine_capture_info(capture_info_a: ty.CaptureInfo, capture_info_b: ty.CaptureInfo): ty.CaptureInfo {
    switch (capture_info_a.capture_kind.partial_cmp(capture_info_b.capture_kind)) {
        case ty.Ordering.Equal:
            if (capture_info_a.capture_kind_expr_id != null || capture_info_b.capture_kind_expr_id == null) {
                return capture_info_a;
            }
            return capture_info_b;
        case ty.Ordering.Greater: return capture_info_a;
        case ty.Ordering.Less: return capture_info_b;
    }
    throw Error("Same capture can't be ByUse and ByValue at the same time");
}`),
    await project("rustc_trait_selection/src/traits/vtable",[
      "fn own_existential_vtable_entries","trait_def_id: DefId","tcx.arena.alloc_from_iter(own_existential_vtable_entries_iter(tcx, trait_def_id))",
      "fn own_existential_vtable_entries_iter","trait_def_id: DefId,","let trait_methods = tcx.associated_items(trait_def_id).in_definition_order().filter(|item| item.is_fn());",
      "let own_entries = trait_methods.filter_map(move |&trait_method| {","let def_id = trait_method.def_id; if trait_method.defaultness(tcx).is_final() { return None; } if !is_vtable_safe_method(tcx, trait_def_id, trait_method) {","return None; } Some(def_id) }); own_entries",
      "fn vtable_entries","trait_ref: ty::TraitRef<'tcx>,","let mut entries = vec![];",
      "entries.extend(TyCtxt::COMMON_VTABLE_ENTRIES);","let existential_trait_ref = ty::ExistentialTraitRef::erase_self_ty(tcx, trait_ref); let own_existential_entries = tcx.own_existential_vtable_entries(existential_trait_ref.def_id); for &def_id in own_existential_entries {",
      "let args = tcx.normalize_erasing_regions(","trait_ref.args","if tcx.instantiate_and_check_impossible_clauses((def_id, args)) {","entries.push(VtblEntry::Vacant); continue; } match ty::Instance::resolve_for_vtable(tcx, ty::TypingEnv::fully_monomorphized(), def_id, args, DUMMY_SP,) { Ok(instance) => entries.push(VtblEntry::Method(instance)),"
    ],`import { TyCtxt, TraitRef, is_vtable_safe_method, VtblEntry, Instance } from "../../../../src/vtable";

export function own_existential_vtable_entries(tcx: TyCtxt, trait_def_id: string) {
    return tcx.arena.alloc_from_iter(own_existential_vtable_entries_iter(tcx, trait_def_id));
}

function own_existential_vtable_entries_iter(tcx: TyCtxt, trait_def_id: string) {
    let trait_methods = tcx.associated_items(trait_def_id).in_definition_order().filter(item => item.is_fn());
    let own_entries = trait_methods.filter_map(trait_method => {
        let def_id = trait_method.def_id;
        if (trait_method.defaultness(tcx).is_final()) return null;
        if (!is_vtable_safe_method(tcx, trait_def_id, trait_method)) return null;
        return def_id;
    });
    return own_entries;
}

export function vtable_entries(tcx: TyCtxt, trait_ref: TraitRef) {
    if (!(trait_ref instanceof TraitRef)) throw Error("trait ref");
    let entries: VtblEntry[] = [];
    for (let entry of TyCtxt.COMMON_VTABLE_ENTRIES) entries.push(entry);
    let existential_trait_ref = TraitRef.erase_self_ty(tcx, trait_ref);
    let own_existential_entries = tcx.own_existential_vtable_entries(existential_trait_ref.def_id);
    for (let def_id of own_existential_entries) {
        let args = tcx.normalize_erasing_regions(trait_ref);
        if (tcx.instantiate_and_check_impossible_clauses(def_id, args)) {
            entries.push(VtblEntry.Vacant);
            continue;
        }
        let instance = Instance.resolve_for_vtable(tcx, def_id, args);
        entries.push(VtblEntry.Method(instance));
    }
    return entries;
}`),
    await project("rustc_middle/src/ty/vtable",[
      "pub const COMMON_VTABLE_ENTRIES_DROPINPLACE: usize = 0; pub const COMMON_VTABLE_ENTRIES_SIZE: usize = 1; pub const COMMON_VTABLE_ENTRIES_ALIGN: usize = 2;",
      "fn vtable_min_entries","trait_ref: Option<ty::ExistentialTraitRef<'tcx>>,","let mut count = TyCtxt::COMMON_VTABLE_ENTRIES.len(); let Some(trait_ref) = trait_ref else { return count; }; for def_id in elaborate::supertrait_def_ids(tcx, trait_ref.def_id) { count += tcx.own_existential_vtable_entries(def_id).len(); } count",
      "fn vtable_allocation_provider","let (ty, poly_trait_ref) = key; let vtable_entries = if let Some(poly_trait_ref) = poly_trait_ref { let trait_ref = poly_trait_ref.with_self_ty(tcx, ty); let trait_ref = tcx.erase_and_anonymize_regions(trait_ref); tcx.vtable_entries(trait_ref)","} else { TyCtxt::COMMON_VTABLE_ENTRIES }; assert!(vtable_entries.len() >= vtable_min_entries(tcx, poly_trait_ref));",
      "let layout = match tcx.layout_of(","ty","assert!(layout.is_sized(), \"can't create a vtable for an unsized type\"); let size = layout.size.bytes(); let align = layout.align.bytes(); let ptr_size = tcx.data_layout.pointer_size(); let ptr_align = tcx.data_layout.pointer_align(); let vtable_size = ptr_size * u64::try_from(vtable_entries.len()).unwrap(); let mut vtable = Allocation::new(vtable_size, ptr_align, AllocInit::Uninit, Mutability::Mut, ());",
      "for (idx, entry) in vtable_entries.iter().enumerate() {","let scalar = match *entry { VtblEntry::MetadataDropInPlace => {","Scalar::from_maybe_pointer(Pointer::null(), &tcx)","VtblEntry::MetadataSize => Scalar::from_uint(size, ptr_size), VtblEntry::MetadataAlign => Scalar::from_uint(align, ptr_size), VtblEntry::Vacant => continue, VtblEntry::Method(instance) => { let fn_alloc_id = tcx.reserve_and_set_fn_alloc(instance, CTFE_ALLOC_SALT); let fn_ptr = Pointer::from(fn_alloc_id); Scalar::from_pointer(fn_ptr, &tcx)",
      "vtable.write_scalar(&tcx, alloc_range(ptr_size * idx, ptr_size), scalar)","vtable.mutability = Mutability::Not; tcx.reserve_and_set_memory_alloc(tcx.mk_const_alloc(vtable))"
    ],`import { TyCtxt, TraitRef, VtblEntry, Allocation, Scalar, Pointer, Mutability, alloc_range } from "../../../../src/vtable";

export const COMMON_VTABLE_ENTRIES_DROPINPLACE = 0;
export const COMMON_VTABLE_ENTRIES_SIZE = 1;
export const COMMON_VTABLE_ENTRIES_ALIGN = 2;

export function vtable_min_entries(tcx: TyCtxt, trait_ref: TraitRef | null) {
    let count = TyCtxt.COMMON_VTABLE_ENTRIES.length;
    if (!trait_ref) return count;
    for (let def_id of tcx.supertrait_def_ids(trait_ref.def_id)) {
        count += tcx.own_existential_vtable_entries(def_id).length;
    }
    return count;
}

export function vtable_allocation_provider(tcx: TyCtxt, key: {ty:string, poly_trait_ref:TraitRef | null}) {
    let {ty, poly_trait_ref} = key;
    let vtable_entries;
    if (poly_trait_ref) {
        let trait_ref = poly_trait_ref.with_self_ty(tcx, ty);
        trait_ref = tcx.erase_and_anonymize_regions(trait_ref);
        vtable_entries = tcx.vtable_entries(trait_ref);
    } else {
        vtable_entries = TyCtxt.COMMON_VTABLE_ENTRIES;
    }
    if (vtable_entries.length < vtable_min_entries(tcx, poly_trait_ref)) throw Error("vtable size");
    let layout = tcx.layout_of(ty);
    if (!layout.is_sized()) throw Error("can't create a vtable for an unsized type");
    let size = layout.size.bytes();
    let align = layout.align.bytes();
    let ptr_size = tcx.data_layout.pointer_size();
    let ptr_align = tcx.data_layout.pointer_align();
    let vtable_size = ptr_size * vtable_entries.length;
    let vtable = new Allocation(vtable_size, ptr_align);
    for (let idx=0; idx<vtable_entries.length; idx++) {
        let entry = vtable_entries[idx];
        if (!(entry instanceof VtblEntry)) throw Error("vtable entry");
        let scalar: string;
        switch (entry.kind) {
            case VtblEntry.MetadataDropInPlace:
                scalar = Scalar.from_maybe_pointer(Pointer.null(), tcx);
                break;
            case VtblEntry.MetadataSize: scalar = Scalar.from_uint(size, ptr_size); break;
            case VtblEntry.MetadataAlign: scalar = Scalar.from_uint(align, ptr_size); break;
            case VtblEntry.Vacant.kind: continue;
            default:
                let fn_alloc_id = tcx.reserve_and_set_fn_alloc(entry.instance);
                let fn_ptr = Pointer.from(fn_alloc_id);
                scalar = Scalar.from_pointer(fn_ptr, tcx);
        }
        vtable.write_scalar(tcx, alloc_range(ptr_size * idx, ptr_size), scalar);
    }
    vtable.mutability = Mutability.Not;
    return tcx.reserve_and_set_memory_alloc(tcx.mk_const_alloc(vtable));
}`),
    await project("rustc_infer/src/infer/relate/type_relating",[
      "fn cx(&self) -> TyCtxt<'tcx> { self.infcx.tcx }",
      "fn relate_ty_args","a_ty: Ty<'tcx>, b_ty: Ty<'tcx>, def_id: DefId, a_args: ty::GenericArgs<'tcx>, b_args: ty::GenericArgs<'tcx>,",
      "if self.ambient_variance == ty::Invariant { relate_args_invariantly(self, a_args, b_args)?; Ok(a_ty) } else { let variances = self.cx().variances_of(def_id); combine_ty_args(self.infcx, self, a_ty, b_ty, variances, a_args, b_args, |_| a_ty) }",
      "fn relate_with_variance","variance: ty::Variance, _info: ty::VarianceDiagInfo<TyCtxt<'tcx>>, a: T, b: T,",
      "let old_ambient_variance = self.ambient_variance; self.ambient_variance = self.ambient_variance.xform(variance);",
      "let r = if self.ambient_variance == ty::Bivariant { Ok(a) } else { self.relate(a, b) }; self.ambient_variance = old_ambient_variance; r",
      "fn tys","a: Ty<'tcx>, b: Ty<'tcx>","if a == b { return Ok(a); } let infcx = self.infcx; let a = infcx.shallow_resolve(a); let b = infcx.shallow_resolve(b); match (a.kind(), b.kind()) { (ty::Infer(TyVar(a_id)), ty::Infer(TyVar(b_id))) => { match self.ambient_variance {",
      "ty::Invariant => { infcx.inner.borrow_mut().type_variables().equate(a_id, b_id); } ty::Bivariant => { unreachable!(\"Expected bivariance to be handled in relate_with_variance\") }",
      "(ty::Infer(TyVar(a_vid)), _) => { infcx.instantiate_ty_var(self, true, a_vid, self.ambient_variance, b)?; } (_, ty::Infer(TyVar(b_vid))) => { infcx.instantiate_ty_var(self, false, b_vid, self.ambient_variance.xform(ty::Contravariant), a, )?; }",
      "_ => { super_combine_tys(infcx, self, a, b)?; } } Ok(a)"
    ],`import * as ty from "../../../../../src/variance";

export function cx(self: ty.TypeRelation) { return self.infcx.tcx; }

export function relate_ty_args(self: ty.TypeRelation, a_ty: ty.Ty, b_ty: ty.Ty, def_id: string, a_args: ty.Ty[], b_args: ty.Ty[]) {
    if (self.ambient_variance === ty.Invariant) {
        ty.relate_args_invariantly(self, a_args, b_args);
        return a_ty;
    }
    let variances = self.cx().variances_of(def_id);
    return ty.combine_ty_args(self.infcx, self, a_ty, b_ty, variances, a_args, b_args, _ => a_ty);
}

export function relate_with_variance(self: ty.TypeRelation, variance: number, _info: number, a: ty.Ty, b: ty.Ty): ty.Ty {
    let old_ambient_variance = self.ambient_variance;
    self.ambient_variance = self.ambient_variance.xform(variance);
    try {
        let r = self.ambient_variance === ty.Bivariant ? a : self.relate(a, b);
        return r;
    } finally {
        self.ambient_variance = old_ambient_variance;
    }
}

export function tys(self: ty.TypeRelation, a: ty.Ty, b: ty.Ty): ty.Ty {
    if (a === b) return a;
    let infcx = self.infcx;
    a = infcx.shallow_resolve(a);
    b = infcx.shallow_resolve(b);
    if (a.is_ty_var() && b.is_ty_var()) {
        let a_id = a.vid, b_id = b.vid;
        if (self.ambient_variance === ty.Invariant) {
            infcx.inner.borrow_mut().type_variables().equate(a_id, b_id);
        } else if (self.ambient_variance === ty.Bivariant) {
            throw Error("Expected bivariance to be handled in relate_with_variance");
        }
    } else if (a.is_ty_var()) {
        let a_vid = a.vid;
        infcx.instantiate_ty_var(self, true, a_vid, self.ambient_variance, b);
    } else if (b.is_ty_var()) {
        let b_vid = b.vid;
        infcx.instantiate_ty_var(self, false, b_vid, self.ambient_variance.xform(ty.Contravariant), a);
    } else {
        infcx.super_combine_tys(self, a, b);
    }
    return a;
}`),
  ];
}
if(import.meta.main)await writeFragments(await genericFragments());

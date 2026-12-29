// Link the provider to the same obligation constructor and implicit
// proof helper as QueryTypeOp. Input interfaces model the interner and
// recursive solver supplied by the inference context.
import {definition} from "./expansion-bridge";
import {binding} from "./flow-bindings";
import {signature,variantTags} from "./lint-handler";
import {verifyEvent} from "./linked-schema";
import {same} from "./query-contract";
import {predicatePath} from "./query-proof";
import type {RecordScope,RecordIndex} from "./record-index";
import {rustTokens} from "./rust";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

export function selectionInputs(ctx:RecordIndex,query:string,debug:boolean){
  const s=ctx.scope;
  const infer=definition(s,"TyCtxtInferExt","trait","rustc_infer::infer");
  const select=definition(s,"SelectionContext","struct","rustc_trait_selection::traits::select");
  const result=definition(s,"EvaluationResult","enum","rustc_middle::traits::select");
  definition(s,"OverflowError","enum",result.id);
  const traits=definition(s,"TraitQueryMode","enum","rustc_trait_selection::traits");
  const tcx=definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  definition(s,"ParamEnvAnd","struct","rustc_middle::ty");
  const cause=definition(s,"ObligationCause","struct","rustc_middle::traits");
  definition(s,"DUMMY_SP","const","rustc_span::span_encoding");
  const queries=definition(s,"Providers","struct","rustc_middle::queries");
  const goal=definition(s,"CanonicalPredicateGoal","type","rustc_middle::traits::query");
  const ob=binding(s,"Obligation","struct");
  const helper=binding(s,"implicit_fast_path","fn");
  need(helper.owner.id==="rustc_trait_selection::traits::util"&&ob.owner.id==="rustc_infer::traits","predicate bindings");
  for(const key of ["TyCtxt","EvaluationResult","OverflowError","TraitQueryMode"])same(select,key,binding(s,key));
  same(ob.owner,"ObligationCause",binding(s,"ObligationCause"));
  same(select,"PredicateObligation",binding(ob.owner,"PredicateObligation","type"));
  signature(queries,"query "+query+"(goal:CanonicalPredicateGoal<'tcx>)->Result<EvaluationResult,OverflowError>{");
  signature(goal,"pub type CanonicalPredicateGoal<'tcx>=CanonicalQueryInput<'tcx,ty::ParamEnvAnd<'tcx,ty::Predicate<'tcx>>>;");
  signature(tcx,"pub fn next_trait_solver_globally(self)->bool{");
  signature(tcx,"pub fn disable_trait_solver_fast_paths(self)->bool{");
  signature(infer,"fn infer_ctxt(self)->InferCtxtBuilder<'tcx>{");
  const {ctor,cast,api}=predicatePath(ctx,ob,helper.name,"rustc_middle::ty::Predicate");
  const core=selectionCore(ctx,debug,infer,select,result,traits,api.spec,ctor);
  ctx.provide(s,"inputs",`export * from "${core}";
export { DUMMY_SP } from "${ctx.relative(cause,"cause.inputs")}";
export { ObligationCause } from "${ctx.relative(cause,"cause")}";
export { UpcastFrom } from "${cast}";
export { implicit_fast_path } from "${api.helper}";
`);
  return ctx.relative(s,"inputs");
}

// Both query modes use the same SelectionContext class. Keep the source
// projection in the crate that defines it, independent of the first caller.
export function selectionCore(ctx:RecordIndex,debug:boolean,infer:RecordScope,select:RecordScope,
    result:RecordScope,traits:RecordScope,ty:string,ctor:string){
  need(infer.id==="rustc_infer::infer"&&select.id==="rustc_trait_selection::traits::select"&&
    traits.id==="rustc_trait_selection::traits"&&result.id==="rustc_middle::traits::select","solver inputs");
  const freshener=definition(select,"TypeFreshener","struct","rustc_infer::infer::freshen");
  signature(select,"fn evaluate_predicate_recursively<'o>(&mut self,previous_stack:TraitObligationStackList<'o,'tcx>,obligation:PredicateObligation<'tcx>,)->Result<EvaluationResult,OverflowError>{");
  signature(select,"struct ProvisionalEvaluationCache<'tcx>{dfn:Cell<usize>,map:RefCell<FxIndexMap<ty::PolyTraitClause<'tcx>,ProvisionalEvaluation>>,wf_args:RefCell<Vec<(ty::Term<'tcx>,usize)>>,}");
  verifyEvent(select,"debug",["?","query_mode",",",'"with_query_mode"']);
  const modeEnum=variantTags(traits,"TraitQueryMode");
  need(ctx.recordExport?.(result,"EvaluationResult","export enum EvaluationResult {")&&
    ctx.recordExport(result,"OverflowError","export const OverflowError = {"),"selection result types");
  const values=ctx.link(result);

  const groups=new Map<RecordScope,{rs:string[];ts:string[]}>();
  function part(owner:RecordScope,rs:string,ts:string){
    signature(owner,rs);
    if(!debug)ts=ts.replace(/^ *debug_assert\(.*\);\n/m,"");
    let g=groups.get(owner);
    if(!g)groups.set(owner,g={rs:[],ts:[]});
    g.rs.push(rustTokens(rs).join(" "));g.ts.push(ts);
    return ts;
  }
  const fresh=part(freshener,
`pub fn new(infcx: &'a InferCtxt<'tcx>) -> TypeFreshener<'a, 'tcx> {
    TypeFreshener {
        infcx,
        ty_freshen_count: 0,
        const_freshen_count: 0,
        ty_freshen_map: Default::default(),
        const_freshen_map: Default::default(),
    }
}`,
`    fresh<tcx>(infcx: InferCtxt<tcx>): TypeFreshener<tcx> {
        return {
            infcx,
            ty_freshen_count: 0,
            const_freshen_count: 0,
            ty_freshen_map: new Map(),
            const_freshen_map: new Map(),
        };
    },`);
  const builder=canonicalBuild(infer,part);
  const initialize=part(select,
`pub fn new(infcx: &'cx InferCtxt<'tcx>) -> SelectionContext<'cx, 'tcx> {
    SelectionContext {
        infcx,
        freshener: TypeFreshener::new(infcx),
        query_mode: TraitQueryMode::Standard,
    }
}`,
`    static new<tcx>(infcx: InferCtxt<tcx>): SelectionContext<tcx> {
        return new SelectionContext(
            infcx,
            TypeFreshener.fresh(infcx),
            TraitQueryMode.Standard,
        );
    }`);
  const mode=part(select,
`pub fn with_query_mode(
    infcx: &'cx InferCtxt<'tcx>,
    query_mode: TraitQueryMode,
    ) -> SelectionContext<'cx, 'tcx> {
    debug!(?query_mode, "with_query_mode");
    SelectionContext { query_mode, ..SelectionContext::new(infcx) }
}`,
`    static with_query_mode<tcx>(
        infcx: InferCtxt<tcx>,
        query_mode: TraitQueryMode,
    ): SelectionContext<tcx> {
        debug("with_query_mode")?.(query_mode);
        const result = SelectionContext.new(infcx);
        result.query_mode = query_mode;
        return result;
    }`);
  const evaluate=part(select,
`pub fn evaluate_root_obligation(
    &mut self,
    obligation: &PredicateObligation<'tcx>,
    ) -> Result<EvaluationResult, OverflowError> {
    debug_assert!(!self.infcx.next_trait_solver());
    self.evaluation_probe(|this| {
        let goal = this
            .infcx
            .deeply_resolve_ignoring_regions((obligation.predicate, obligation.param_env));
        let mut result = this.evaluate_predicate_recursively(
            TraitObligationStackList::empty(&ProvisionalEvaluationCache::default()),
            obligation.clone(),
        )?;
        if this.infcx.deeply_resolve_ignoring_regions(goal) != goal {
            result = result.max(EvaluatedToAmbig);
        }
        Ok(result)
    })
}`,
`    evaluate_root_obligation(
        obligation: PredicateObligation<tcx>,
    ): Result<EvaluationResult, OverflowError> {
        debug_assert(!this.infcx.next_trait_solver());
        return this.evaluation_probe(() => {
            let goal = this.infcx.deeply_resolve_ignoring_regions([obligation.predicate, obligation.param_env]);
            let result = this.evaluate_predicate_recursively(
                TraitObligationStackList.empty(ProvisionalEvaluationCache.default<tcx>()),
                clone(obligation),
            );
            if (!result.ok) return result;
            if (!eq(this.infcx.deeply_resolve_ignoring_regions(goal), goal)) {
                return Ok(Math.max(result.value, EvaluatedToAmbig));
            }
            return Ok(result.value);
        });
    }`);
  const probe=part(select,
`fn evaluation_probe(
    &mut self,
    op: impl FnOnce(&mut Self) -> Result<EvaluationResult, OverflowError>,
    ) -> Result<EvaluationResult, OverflowError> {
    self.infcx.probe(|snapshot| -> Result<EvaluationResult, OverflowError> {
        let outer_universe = self.infcx.universe();
        let result = op(self)?;

        match self.infcx.leak_check(outer_universe, Some(snapshot)) {
            Ok(()) => {}
            Err(_) => return Ok(EvaluatedToErr),
        }

        if self.infcx.opaque_types_added_in_snapshot(snapshot) {
            return Ok(result.max(EvaluatedToOkModuloOpaqueTypes));
        }

        if self.infcx.region_constraints_added_in_snapshot(snapshot) {
            Ok(result.max(EvaluatedToOkModuloRegions))
        } else {
            Ok(result)
        }
    })
}`,
`    private evaluation_probe(
        op: (self: SelectionContext<tcx>) => Result<EvaluationResult, OverflowError>,
    ): Result<EvaluationResult, OverflowError> {
        const self = this;
        return self.infcx.probe((snapshot): Result<EvaluationResult, OverflowError> => {
            let outer_universe = self.infcx.universe();
            let result = op(self);
            if (!result.ok) return result;

            if (!self.infcx.leak_check(outer_universe, Some(snapshot)).ok) {
                return Ok(EvaluatedToErr);
            }
            if (self.infcx.opaque_types_added_in_snapshot(snapshot)) {
                return Ok(Math.max(result.value, EvaluatedToOkModuloOpaqueTypes));
            }
            if (self.infcx.region_constraints_added_in_snapshot(snapshot)) {
                return Ok(Math.max(result.value, EvaluatedToOkModuloRegions));
            } else {
                return Ok(result.value);
            }
        });
    }`);
  const cache=part(select,
`fn default() -> Self {
    Self { dfn: Cell::new(0), map: Default::default(), wf_args: Default::default() }
}`,
`    default<tcx>(): ProvisionalEvaluationCache<tcx> {
        return { dfn: Cell.create(0), map: new Map(), wf_args: [] };
    },`);
  const empty=part(select,
`fn empty(cache: &'o ProvisionalEvaluationCache<'tcx>) -> TraitObligationStackList<'o, 'tcx> {
    TraitObligationStackList { cache, head: None }
}`,
`    empty<tcx>(cache: ProvisionalEvaluationCache<tcx>): TraitObligationStackList<tcx> {
        return { cache, head: None };
    },`);
  for(const [owner,g] of groups)checkSimilarity(owner.id+"::canonical",g.rs.join("\n"),g.ts.join("\n"));
  return ctx.provide(select,"evaluation",`import { Result, Ok, Some, None, debug_assert, usize } from "@rc2ts/compat";
import { debug } from "@rc2ts/host";
import * as ty from "${ty}";
import { EvaluationResult, OverflowError } from "${values}";
import { Obligation } from "${ctor}";
import type { Span } from "rustc_middle/traits/@cause.inputs";
export { EvaluationResult, OverflowError, Obligation, ty, type Result, Ok, debug };
export { assert } from "@rc2ts/compat";
${modeEnum}
const {EvaluatedToAmbig, EvaluatedToErr, EvaluatedToOkModuloOpaqueTypes, EvaluatedToOkModuloRegions} = EvaluationResult;
export interface Providers<tcx> {
    evaluate_obligation?: (tcx: TyCtxt<tcx>, goal: CanonicalPredicateGoal<tcx>) => Result<EvaluationResult, OverflowError>;
}
export interface TyCtxt<tcx> extends ty.TyCtxt<tcx> {
    infer_ctxt(): InferCtxtBuilder<tcx>;
    next_trait_solver_globally(): boolean;
    disable_trait_solver_fast_paths(): boolean;
}
export interface ParamEnvAnd<tcx, T> {
    readonly param_env: ty.ParamEnv<tcx>;
    readonly value: T;
}
export type CanonicalPredicateGoal<tcx> = CanonicalQueryInput<tcx, ParamEnvAnd<tcx, ty.Predicate<tcx>>>;
export interface CanonicalQueryInput<tcx, T> {
    readonly canonical: Canonical<tcx,T>;
    readonly typing_mode: readonly [TypingMode<tcx>];
}
export interface Canonical<tcx, T> {
    readonly value: T;
    readonly max_universe: usize;
    readonly var_kinds: readonly Handle<tcx>[];
}
type Handle<tcx> = object & { readonly interner?:tcx };
export type TypingMode<tcx> = Handle<tcx>;
export interface CanonicalVarValues<tcx> { readonly var_values: readonly Handle<tcx>[] }
export type PredicateObligation<tcx> = Obligation<tcx, ty.Predicate<tcx>>;
type Goal<tcx> = readonly [ty.Predicate<tcx>, PredicateObligation<tcx>["param_env"]];
type Snapshot<tcx> = Handle<tcx>;

export abstract class InferCtxtBuilder<tcx> {
    abstract build(mode: TypingMode<tcx>): InferCtxt<tcx>;
${builder}
}
export interface InferCtxt<tcx> {
    instantiate_canonical<T>(span:Span, canonical:Canonical<tcx,T>): {value:T;args:CanonicalVarValues<tcx>};
    next_trait_solver(): boolean;
    probe<R>(op:(snapshot:Snapshot<tcx>)=>R): R;
    universe(): usize;
    leak_check(outer_universe:usize,snapshot:Snapshot<tcx> | null): Result<void,object>;
    opaque_types_added_in_snapshot(snapshot:Snapshot<tcx>): boolean;
    region_constraints_added_in_snapshot(snapshot:Snapshot<tcx>): boolean;
    deeply_resolve_ignoring_regions(goal:Goal<tcx>): Goal<tcx>;
    evaluate_predicate_recursively(self: SelectionContext<tcx>, previous_stack: TraitObligationStackList<tcx>,
        obligation: PredicateObligation<tcx>): Result<EvaluationResult, OverflowError>;
}
interface TypeFreshener<tcx> {
    infcx: InferCtxt<tcx>;
    ty_freshen_count: number;
    const_freshen_count: number;
    ty_freshen_map: Map<Handle<tcx>, ty.Ty<tcx>>;
    const_freshen_map: Map<Handle<tcx>, Handle<tcx>>;
}
const TypeFreshener = {
${fresh}
};
const Cell = { create(value: usize) { return { value }; } };
interface ProvisionalEvaluation { from_dfn: usize; reached_depth: usize; result: EvaluationResult }
interface ProvisionalEvaluationCache<tcx> {
    dfn: {value:usize};
    map: Map<Handle<tcx>,ProvisionalEvaluation>;
    wf_args: [Handle<tcx>,usize][];
}
const ProvisionalEvaluationCache = {
${cache}
};
interface TraitObligationStackList<tcx> {
    cache: ProvisionalEvaluationCache<tcx>;
    head: Handle<tcx> | null;
}
const TraitObligationStackList = {
${empty}
};
function eq<tcx>(left:Goal<tcx>,right:Goal<tcx>){
    return left[0]===right[0] && left[1]===right[1];
}
function clone<tcx>(o:PredicateObligation<tcx>):PredicateObligation<tcx>{
    return {cause:{...o.cause},param_env:o.param_env,predicate:o.predicate,recursion_depth:o.recursion_depth};
}
export class SelectionContext<tcx> {
    private constructor(readonly infcx: InferCtxt<tcx>, readonly freshener: TypeFreshener<tcx>, public query_mode: TraitQueryMode) {
    }
    private evaluate_predicate_recursively(stack:TraitObligationStackList<tcx>, obligation:PredicateObligation<tcx>){
        return this.infcx.evaluate_predicate_recursively(this,stack,obligation);
    }

${initialize}

${mode}

${evaluate}

${probe}
}
`);
}

export function canonicalBuild(infer:RecordScope,part:(s:RecordScope,rs:string,ts:string)=>string){
  return part(infer,
`pub fn build_with_canonical<T>(
    mut self,
    span: Span,
    input: &CanonicalQueryInput<'tcx, T>,
    ) -> (InferCtxt<'tcx>, T, CanonicalVarValues<'tcx>)
    where
    T: TypeFoldable<TyCtxt<'tcx>>,
    {
    let infcx = self.build(input.typing_mode.0);
    let (value, args) = infcx.instantiate_canonical(span, &input.canonical);
    (infcx, value, args)
}`,
`    build_with_canonical<T>(
        span: Span,
        input: CanonicalQueryInput<tcx, T>,
    ): {infcx:InferCtxt<tcx>; value:T; args:CanonicalVarValues<tcx>} {
        const infcx = this.build(input.typing_mode[0]);
        const {value, args} = infcx.instantiate_canonical(span, input.canonical);
        return { infcx, value, args };
    }`);
}

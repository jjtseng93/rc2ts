// Checked projections for the public fulfillment interface. The caller
// supplies both concrete solver constructors and the interner. Selection,
// registration, normalization and error handling remain in Rust order.
import {definition} from "./expansion-bridge";
import {signature,variantTags} from "./lint-handler";
import {languageTable} from "./lint-item";
import {find,same} from "./query-contract";
import type {RecordIndex,RecordScope} from "./record-index";
import {markedValues} from "./type-visitation";
import {obligationConstructor} from "./inherent-cast";
import {obligationCause} from "./obligation-cause";
import {verifyEvent} from "./linked-schema";
import {ensure} from "./body-inputs";
import {checkSimilarity} from "./similarity";

const fulfillment=[
  `pub enum FulfillmentEngine<'tcx, E> {
    Old(FulfillmentContext<'tcx, E>),
    Next(NextFulfillmentCtxt<'tcx, E>),
}
impl<'tcx, E> FulfillmentEngine<'tcx, E>
where
    E: FromSolverError<'tcx, NextSolverError<'tcx>> + FromSolverError<'tcx, OldSolverError<'tcx>>,
{
    pub fn new(infcx: &InferCtxt<'tcx>) -> Self {
        if infcx.next_trait_solver() {
            FulfillmentEngine::Next(NextFulfillmentCtxt::new(infcx))
        } else {
            assert!(
                !infcx.tcx.next_trait_solver_globally(),
                "using old solver even though new solver is enabled globally"
            );
            FulfillmentEngine::Old(FulfillmentContext::new(infcx))
        }
    }
}`,
  `impl<'tcx, E> TraitEngine<'tcx, E> for FulfillmentEngine<'tcx, E>
where
    E: FromSolverError<'tcx, NextSolverError<'tcx>> + FromSolverError<'tcx, OldSolverError<'tcx>>,
{
    fn register_predicate_obligation(
        &mut self,
        infcx: &InferCtxt<'tcx>,
        obligation: PredicateObligation<'tcx>,
    ) {
        match self {
            FulfillmentEngine::Old(engine) => {
                engine.register_predicate_obligation(infcx, obligation)
            }
            FulfillmentEngine::Next(engine) => {
                engine.register_predicate_obligation(infcx, obligation)
            }
        }
    }
    fn register_predicate_obligations(
        &mut self,
        infcx: &InferCtxt<'tcx>,
        obligations: PredicateObligations<'tcx>,
    ) {
        match self {
            FulfillmentEngine::Old(engine) => {
                engine.register_predicate_obligations(infcx, obligations)
            }
            FulfillmentEngine::Next(engine) => {
                engine.register_predicate_obligations(infcx, obligations)
            }
        }
    }
    fn try_evaluate_obligations(&mut self, infcx: &InferCtxt<'tcx>) -> TraitErrors<E> {
        match self {
            FulfillmentEngine::Old(engine) => engine.try_evaluate_obligations(infcx),
            FulfillmentEngine::Next(engine) => engine.try_evaluate_obligations(infcx),
        }
    }
    fn collect_remaining_errors(&mut self, infcx: &InferCtxt<'tcx>) -> TraitErrors<E> {
        match self {
            FulfillmentEngine::Old(engine) => engine.collect_remaining_errors(infcx),
            FulfillmentEngine::Next(engine) => engine.collect_remaining_errors(infcx),
        }
    }`,
  `pub struct ObligationCtxt<'a, 'tcx, E = ScrubbedTraitError<'tcx>> {
    pub infcx: &'a InferCtxt<'tcx>,
    engine: RefCell<FulfillmentEngine<'tcx, E>>,
}`,
  `impl<'a, 'tcx> ObligationCtxt<'a, 'tcx, ScrubbedTraitError<'tcx>> {
    pub fn new(infcx: &'a InferCtxt<'tcx>) -> Self {
        Self { infcx, engine: RefCell::new(FulfillmentEngine::new(infcx)) }
    }
}`,
  `impl<'a, 'tcx, E> ObligationCtxt<'a, 'tcx, E>
where
    E: FromSolverError<'tcx, NextSolverError<'tcx>> + FromSolverError<'tcx, OldSolverError<'tcx>>,
{
    pub fn register_obligation(&self, obligation: PredicateObligation<'tcx>) {
        self.engine.borrow_mut().register_predicate_obligation(self.infcx, obligation);
    }`,
  `pub fn register_infer_ok_obligations<T>(&self, infer_ok: InferOk<'tcx, T>) -> T {
        let InferOk { value, obligations } = infer_ok;
        self.engine.borrow_mut().register_predicate_obligations(self.infcx, obligations);
        value
    }
    pub fn register_bound(
        &self,
        cause: ObligationCause<'tcx>,
        param_env: ty::ParamEnv<'tcx>,
        ty: Ty<'tcx>,
        def_id: DefId,
    ) {
        let tcx = self.infcx.tcx;
        let trait_ref = ty::TraitRef::new(tcx, def_id, [ty]);
        self.register_obligation(Obligation {
            cause,
            recursion_depth: 0,
            param_env,
            predicate: trait_ref.upcast(tcx),
        });
    }
    pub fn normalize<T: TypeFoldable<TyCtxt<'tcx>>>(
        &self,
        cause: &ObligationCause<'tcx>,
        param_env: ty::ParamEnv<'tcx>,
        value: Unnormalized<'tcx, T>,
    ) -> T {
        let infer_ok = self.infcx.at(cause, param_env).normalize(value);
        self.register_infer_ok_obligations(infer_ok)
    }`,
  `pub fn relate<T: ToTrace<'tcx>>(
        &self,
        cause: &ObligationCause<'tcx>,
        param_env: ty::ParamEnv<'tcx>,
        variance: Variance,
        expected: T,
        actual: T,
    ) -> Result<(), TypeError<'tcx>> {
        self.infcx
            .relate_raw(cause, param_env, DefineOpaqueTypes::Yes, expected, variance, actual)
            .map(|infer_ok| self.register_infer_ok_obligations(infer_ok))
    }`,
  `#[must_use]
    pub fn evaluate_obligations_error_on_ambiguity(&self) -> TraitErrors<E> {
        self.engine.borrow_mut().evaluate_obligations_error_on_ambiguity(self.infcx)
    }`,
];

const errors=[
  `pub enum TraitErrors<E> {
    HasErrors(ThinVec<E>),
    NoErrors,
}
impl<E> TraitErrors<E> {`,
  `#[inline]
    pub fn has_errors(&self) -> bool {
        matches!(self, TraitErrors::HasErrors(_))
    }
    #[inline]
    pub fn no_errors(&self) -> bool {
        matches!(self, TraitErrors::NoErrors)
    }`,
  `pub trait TraitEngine<'tcx, E: 'tcx>: 'tcx {`,
  `fn try_evaluate_obligations(&mut self, infcx: &InferCtxt<'tcx>) -> TraitErrors<E>;
    fn collect_remaining_errors(&mut self, infcx: &InferCtxt<'tcx>) -> TraitErrors<E>;`,
  `#[must_use]
    fn evaluate_obligations_error_on_ambiguity(
        &mut self,
        infcx: &InferCtxt<'tcx>,
    ) -> TraitErrors<E> {
        let errors = self.try_evaluate_obligations(infcx);
        if errors.has_errors() {
            return errors;
        }
        self.collect_remaining_errors(infcx)
    }`,
];
const probes=[
  `pub fn type_known_to_meet_bound_modulo_regions<'tcx>(
    infcx: &InferCtxt<'tcx>,
    param_env: ty::ParamEnv<'tcx>,
    ty: Ty<'tcx>,
    def_id: DefId,
) -> bool {
    let trait_ref = ty::TraitRef::new(infcx.tcx, def_id, [ty]);
    pred_known_to_hold_modulo_regions(infcx, param_env, trait_ref)
}`,
  `#[instrument(level = "debug", skip(infcx, param_env, pred), ret)]
fn pred_known_to_hold_modulo_regions<'tcx>(
    infcx: &InferCtxt<'tcx>,
    param_env: ty::ParamEnv<'tcx>,
    pred: impl Upcast<TyCtxt<'tcx>, ty::Predicate<'tcx>>,
) -> bool {
    let obligation = Obligation::new(infcx.tcx, ObligationCause::dummy(), param_env, pred);
    let result = infcx.evaluate_obligation_no_overflow(&obligation);
    debug!(?result);
    if result.must_apply_modulo_regions() {
        true
    } else if result.may_apply() && !infcx.next_trait_solver() {
        let goal =
            infcx.deeply_resolve_ignoring_regions((obligation.predicate, obligation.param_env));
        infcx.probe(|_| {
            let ocx = ObligationCtxt::new(infcx);
            ocx.register_obligation(obligation);
            let errors = ocx.evaluate_obligations_error_on_ambiguity();
            match errors {
                TraitErrors::NoErrors => infcx.deeply_resolve_ignoring_regions(goal) == goal,
                TraitErrors::HasErrors(errors) => {
                    debug!(?errors);
                    false
                }
            }
        })
    } else {
        false
    }
}`,
];

function checked(s:RecordScope,rows:string[],ends:number[],ts:string,name:string){
  for(const row of rows)signature(s,row);
  const rust=rows.map((row,i)=>row+(ends.includes(i)?"}":"")).join("\n");
  checkSimilarity(s.id+"::"+name,rust,ts);
  return ts;
}

export function engineInputs(ctx:RecordIndex,scope:RecordScope){
  const errorsOwner=definition(scope,"TraitErrors","enum","rustc_infer::traits::engine");
  definition(scope,"TraitEngine","trait",errorsOwner.id);
  const original=definition(scope,"FulfillmentContext","struct","rustc_trait_selection::traits::fulfill");
  const next=find(scope,"NextFulfillmentCtxt");
  ensure(next.kind==="struct"&&next.name==="FulfillmentCtxt"&&next.owner.id==="rustc_trait_selection::solve::fulfill","next engine");
  signature(original,"pub(super) fn new(infcx:&InferCtxt<'tcx>)->FulfillmentContext<'tcx,E>");
  signature(next.owner,"pub fn new(infcx:&InferCtxt<'tcx>)->FulfillmentCtxt<'tcx,E>");
  const define=definition(scope,"DefineOpaqueTypes","enum","rustc_infer::infer::at");
  signature(define,"pub enum DefineOpaqueTypes{Yes,No,}");
  const variance=definition(scope,"Variance","enum","rustc_type_ir");
  signature(variance,"Covariant,");
  const infer=definition(scope,"InferCtxt","struct","rustc_infer::infer");
  signature(infer,"pub fn next_trait_solver(&self)->bool");
  signature(define,"pub fn at<'a>(&'a self,cause:&'a ObligationCause<'tcx>,param_env:ty::ParamEnv<'tcx>,)->At<'a,'tcx>");
  signature(define,`pub fn relate_raw<T>(&self,cause:&ObligationCause<'tcx>,param_env:ParamEnv<'tcx>,
    define_opaque_types:DefineOpaqueTypes,expected:T,variance:ty::Variance,actual:T,)->InferResult<'tcx,()>`);
  const traits=scope.parent?.();
  ensure(traits,"trait selection module");
  const select=definition(traits,"EvaluationResult","enum","rustc_middle::traits::select");
  const translated=ctx.load(select);
  ensure(translated?.includes("export const EvaluationResultImpl =")&&translated.includes("must_apply_modulo_regions(")&&
    translated.includes("may_apply:"),"obligation evaluation results");
  const evaluation=ctx.link(select);
  const middle=definition(scope,"ty::ParamEnv","struct","rustc_middle::ty");
  const tcx=definition(traits,"TyCtxt","struct","rustc_middle::ty::context");
  const lang=middle.parent?.()?.child("middle")?.child("lang_items");
  ensure(lang,"language items");
  signature(lang,"pub fn require_lang_item(self,lang_item:LangItem,span:Span)->DefId");
  const langItems=languageTable(ctx,"LangItem","LangItem",lang);
  const cause=definition(scope,"ObligationCause","struct","rustc_middle::traits");
  const obligation=obligationCause(ctx,cause);
  const ob=find(scope,"Obligation");
  same(traits,"Obligation",ob);
  same(traits,"ObligationCause",find(scope,"ObligationCause"));
  same(traits,"InferCtxt",find(scope,"InferCtxt"));
  const up=definition(traits,"Upcast","trait","rustc_type_ir::upcast");
  ensure(ctx.recordExport?.(up,"Upcast","export function Upcast<I, T, U>("),"generic Upcast impl");
  const {ctor}=obligationConstructor(ctx,ob,"with_depth",ctx.link(up));
  const alias=definition(scope,"Unnormalized","type","rustc_middle::ty::sty");
  signature(alias,"pub type Unnormalized<'tcx,T>=ir::Unnormalized<TyCtxt<'tcx>,T>;");
  const marker=definition(alias,"ir::Unnormalized","struct","rustc_type_ir::unnormalized");
  const mark=ctx.provide(marker,"constructors",markedValues(marker,"new").ts);
  const reference=definition(scope,"ty::TraitRef","type","rustc_middle::ty::predicate");
  signature(reference,"pub type TraitRef<'tcx>=ir::TraitRef<TyCtxt<'tcx>>;");
  const ir=definition(reference,"ir::TraitRef","struct","rustc_type_ir::predicate");
  signature(ir,"pub fn new(interner:I,trait_def_id:I::TraitId,args:impl IntoIterator<Item:Into<I::GenericArg>>,)->Self");
  signature(reference,"impl<'tcx> UpcastFrom<TyCtxt<'tcx>,TraitRef<'tcx>> for Predicate<'tcx>");
  const err=checked(errorsOwner,errors,[1,4],`export class TraitErrors<E> {
    constructor(readonly errors: ThinVec<E> | null) {}

    public has_errors(): bool {
        return this.errors !== null;
    }

    public no_errors(): bool {
        return this.errors === null;
    }
}

export abstract class TraitEngine<$tcx, E> {
    abstract try_evaluate_obligations(infcx: InferCtxt<$tcx>): TraitErrors<E>;
    abstract collect_remaining_errors(infcx: InferCtxt<$tcx>): TraitErrors<E>;

    evaluate_obligations_error_on_ambiguity(infcx: InferCtxt<$tcx>): TraitErrors<E> {
        let errors = this.try_evaluate_obligations(infcx);
        if (errors.has_errors()) {
            return errors;
        }
        return this.collect_remaining_errors(infcx);
    }
}
`,"TraitErrors");
  const types=ctx.provide(errorsOwner,"evaluation",`import type { bool } from "@rc2ts/compat";
import type { InferCtxt } from "${scope.id.replaceAll("::","/")}/@bounds";
type ThinVec<T> = readonly T[];

${err}`);
  const methods=checked(scope,fulfillment,[1,7],`export class FulfillmentEngine<$tcx> extends TraitEngine<$tcx, TraitError> {
    private constructor(readonly tag: "Old" | "Next", private engine: Solver<$tcx>) { super(); }

    public static new<$tcx>(infcx: InferCtxt<$tcx>): FulfillmentEngine<$tcx> {
        const { NextFulfillmentCtxt, FulfillmentContext } = infcx.tcx.solvers;
        if (infcx.next_trait_solver()) {
            return new FulfillmentEngine("Next", NextFulfillmentCtxt(infcx));
        } else {
            assert(!infcx.tcx.next_trait_solver_globally(),
                "using old solver even though new solver is enabled globally");
            return new FulfillmentEngine("Old", FulfillmentContext(infcx));
        }
    }

    register_predicate_obligation(infcx: InferCtxt<$tcx>, obligation: PredicateObligation<$tcx>) {
        const engine = this.engine;
        switch (this.tag) {
            case "Old": return engine.register_predicate_obligation(infcx, obligation);
            case "Next": return engine.register_predicate_obligation(infcx, obligation);
        }
    }

    register_predicate_obligations(infcx: InferCtxt<$tcx>, obligations: PredicateObligations<$tcx>) {
        const engine = this.engine;
        switch (this.tag) {
            case "Old": return engine.register_predicate_obligations(infcx, obligations);
            case "Next": return engine.register_predicate_obligations(infcx, obligations);
        }
    }

    try_evaluate_obligations(infcx: InferCtxt<$tcx>) {
        const engine = this.engine;
        switch (this.tag) {
            case "Old": return engine.try_evaluate_obligations(infcx);
            case "Next": return engine.try_evaluate_obligations(infcx);
        }
    }

    collect_remaining_errors(infcx: InferCtxt<$tcx>) {
        const engine = this.engine;
        switch (this.tag) {
            case "Old": return engine.collect_remaining_errors(infcx);
            case "Next": return engine.collect_remaining_errors(infcx);
        }
    }
}

export class ObligationCtxt<$tcx> {
    private constructor(public infcx: InferCtxt<$tcx>, private engine: RefCell<FulfillmentEngine<$tcx>>) {}

    public static new<$tcx>(infcx: InferCtxt<$tcx>): ObligationCtxt<$tcx> {
        return new ObligationCtxt(infcx, RefCell.new(FulfillmentEngine.new(infcx)));
    }

    public register_obligation(obligation: PredicateObligation<$tcx>) {
        this.engine.borrow_mut().register_predicate_obligation(this.infcx, obligation);
    }

    public register_infer_ok_obligations<T>(infer_ok: InferOk<$tcx, T>): T {
        let { value, obligations } = infer_ok;
        this.engine.borrow_mut().register_predicate_obligations(this.infcx, obligations);
        return value;
    }

    public register_bound(
        cause: ObligationCause<$tcx>,
        param_env: ty.ParamEnv<$tcx>,
        ty: Ty<$tcx>,
        def_id: DefId,
    ) {
        let tcx = this.infcx.tcx;
        let trait_ref = tcx.TraitRef.new(tcx, def_id, [ty]);
        this.register_obligation({
            cause,
            recursion_depth: 0,
            param_env,
            predicate: trait_ref.upcast(tcx),
        });
    }

    public normalize<T>(
        cause: ObligationCause<$tcx>,
        param_env: ty.ParamEnv<$tcx>,
        value: Unnormalized<TyCtxt<$tcx>, T>,
    ): T {
        let infer_ok = this.infcx.at(cause, param_env).normalize(value);
        return this.register_infer_ok_obligations(infer_ok);
    }

    public relate<T>(
        cause: ObligationCause<$tcx>,
        param_env: ty.ParamEnv<$tcx>,
        variance: Variance,
        expected: T,
        actual: T,
    ): Result<void, TypeError<$tcx>> {
        let result = this.infcx.relate_raw(cause, param_env, DefineOpaqueTypes.Yes, expected, variance, actual);
        if (!result.ok) return result;
        this.register_infer_ok_obligations(result.value);
        return Ok(undefined);
    }

    public evaluate_obligations_error_on_ambiguity() {
        return this.engine.borrow_mut().evaluate_obligations_error_on_ambiguity(this.infcx);
    }
}
`,"ObligationCtxt");
  const api=`import { type Result, type bool, Ok, assert } from "@rc2ts/compat";
import { RefCell } from "@rc2ts/flow";
import { LangItem } from "${langItems}";
import { Obligation } from "${ctor}";
import { ObligationCause } from "${obligation.spec}";
import { DUMMY_SP } from "${cause.id.replaceAll("::","/")}/@cause.inputs";
import { Unnormalized } from "${mark}";
import type { EvaluationResult } from "${evaluation}";
import { TraitErrors, TraitEngine } from "${types}";

export { type Result, type bool, Obligation, ObligationCause, Unnormalized, DUMMY_SP, LangItem, TraitErrors };

${variantTags(define,"DefineOpaqueTypes")}
${variantTags(variance,"Variance")}

// Rust's types and predicates are interned handles. Equality of either
// handle is identity. The factories supply the upstream solver and the
// associated TraitRef constructor for this particular type context.
export type Ty<C> = object & {readonly interner?: C};
export type DefId = {readonly krate:number;readonly index:number};
export type Predicate<C> = object & {readonly interner?: C};
export type TypeError<C> = object & {readonly interner?: C};
export type TraitError = object;
export type PredicateObligation<C> = Obligation<C, Predicate<C>>;
export type PredicateObligations<C> = readonly PredicateObligation<C>[];
export interface InferOk<C,T> { value:T; obligations:PredicateObligations<C> }
export namespace ty {
    export type ParamEnv<C> = PredicateObligation<C>["param_env"];
    export interface PseudoCanonicalInput<C,T> { typing_env:TypingEnv<C>; value:T }
}
export interface TypingMode<C> { readonly interner?: C; readonly kind:string }
export interface TypingEnv<C> { typing_mode(): TypingMode<C>; param_env: ty.ParamEnv<C> }
export interface TraitRef<C> { upcast(tcx:TyCtxt<C>):Predicate<C> }
export interface Solver<C> {
    register_predicate_obligation(infcx: InferCtxt<C>, obligation: PredicateObligation<C>):void;
    register_predicate_obligations(infcx: InferCtxt<C>, obligations: PredicateObligations<C>):void;
    try_evaluate_obligations(infcx: InferCtxt<C>):TraitErrors<TraitError>;
    collect_remaining_errors(infcx: InferCtxt<C>):TraitErrors<TraitError>;
}
type SolverConstructor<C> = (infcx:InferCtxt<C>) => Solver<C>;
export interface TyCtxt<C> {
    readonly solvers: {NextFulfillmentCtxt:SolverConstructor<C>; FulfillmentContext:SolverConstructor<C>};
    readonly TraitRef: {
        new: (tcx:TyCtxt<C>, def_id:DefId, args:readonly Ty<C>[]) => TraitRef<C>;
        upcast_from(from:TraitRef<C>,tcx:TyCtxt<C>):Predicate<C>;
    };
    readonly TypingMode: {non_body_analysis():TypingMode<C>};
    readonly ty: {ParamEnv: {empty():ty.ParamEnv<C>}};
    infer_ctxt():InferCtxtBuilder<C>;
    next_trait_solver_globally():bool;
    require_lang_item(item:LangItem,span:bigint):DefId;
}
export interface InferCtxtBuilder<C> {
    build(typing_mode:TypingMode<C>):InferCtxt<C>;
    ignoring_regions():InferCtxtBuilder<C>;
    build_with_typing_env(env:TypingEnv<C>):{infcx:InferCtxt<C>;param_env:ty.ParamEnv<C>};
}
export type Goal<C> = readonly [Predicate<C>,ty.ParamEnv<C>];
export interface InferCtxt<C> {
    readonly tcx: TyCtxt<C>;
    next_trait_solver():bool;
    at(cause:ObligationCause<C>,param_env:ty.ParamEnv<C>):{
        normalize<T>(value:Unnormalized<TyCtxt<C>,T>):InferOk<C,T>;
    };
    relate_raw<T>(cause:ObligationCause<C>, param_env:ty.ParamEnv<C>, define:DefineOpaqueTypes,
        expected:T, variance:Variance, actual:T):Result<InferOk<C,void>,TypeError<C>>;
    evaluate_obligation_no_overflow(obligation:PredicateObligation<C>):EvaluationResult;
    deeply_resolve_ignoring_regions(goal:Goal<C>):Goal<C>;
    probe<T>(f:(snapshot:object)=>T):T;
}

${methods}`;
  const spec=ctx.provide(scope,"bounds",api);
  return {spec,traits,tcx,lang,evaluation,types};
}

export function knownBound(ctx:RecordIndex,input:ReturnType<typeof engineInputs>){
  const {spec,traits,evaluation}=input;
  for(const field of ["result","errors"])verifyEvent(traits,"debug",["?",field]);
  const code=checked(traits,probes,[],`export function type_known_to_meet_bound_modulo_regions<$tcx>(
    infcx: InferCtxt<$tcx>,
    param_env: ty.ParamEnv<$tcx>,
    ty: Ty<$tcx>,
    def_id: DefId,
): bool {
    let trait_ref = infcx.tcx.TraitRef.new(infcx.tcx, def_id, [ty]);
    return pred_known_to_hold_modulo_regions(infcx, param_env, trait_ref);
}

function pred_known_to_hold_modulo_regions<$tcx>(
    infcx: InferCtxt<$tcx>,
    param_env: ty.ParamEnv<$tcx>,
    pred: TraitRef<$tcx>,
): bool {
    return instrument_ret("pred_known_to_hold_modulo_regions", {}, () => {
        let obligation = Obligation.new(infcx.tcx, ObligationCause.dummy<$tcx>(), param_env, pred, infcx.tcx.TraitRef);
        let result = infcx.evaluate_obligation_no_overflow(obligation);
        debug("?result")?.(result);

        if (EvaluationResultImpl.must_apply_modulo_regions(result)) {
            return true;
        } else if (EvaluationResultImpl.may_apply(result) && !infcx.next_trait_solver()) {
            let goal = infcx.deeply_resolve_ignoring_regions([obligation.predicate, obligation.param_env]);
            return infcx.probe(_ => {
                let ocx = ObligationCtxt.new(infcx);
                ocx.register_obligation(obligation);

                let errors = ocx.evaluate_obligations_error_on_ambiguity();
                if (errors.no_errors()) {
                    let resolved = infcx.deeply_resolve_ignoring_regions(goal);
                    return resolved[0] === goal[0] && resolved[1] === goal[1];
                }
                debug("?errors")?.(errors.errors);
                return false;
            });
        } else {
            return false;
        }
    });
}
`,"type_known_to_meet_bound_modulo_regions");
  return ctx.provide(traits,"known",`import { debug, instrument_ret } from "@rc2ts/host";
import { EvaluationResultImpl } from "${evaluation}";
import { type InferCtxt, type TraitRef, type Ty, type DefId, type bool, Obligation, ObligationCause, ObligationCtxt, ty } from "${spec}";

${code}`);
}

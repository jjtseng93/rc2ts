// Keep the solver contexts structural. Both branches receive the same
// inference state and use the same interned predicates. The diagnostic
// dictionary supplies Debug implementations for fields held by the caller.
interface EvalInputs{
  code:string;shared:string;engine:string;regions:string;result:string;errors:string;cast:string;debug:string;
}
export function evaluationBindings(d:EvalInputs){
  return `import {type InferCtxt as Selection,SelectionContext,ty,type CanonicalPredicateGoal,type PredicateObligation as Base,type Result,Ok,EvaluationResult,OverflowError,assert} from "${d.shared}"
import {type InferCtxt as Engine,ObligationCtxt,ObligationCause,TraitErrors,type Solver} from "${d.engine}"
import {OriginalQueryValues} from "${d.regions}"
import {EvaluationResultImpl} from "${d.result}"
import {impl,ScrubbedTraitError} from "${d.errors}"
import {Upcast as convert,UpcastFrom} from "${d.cast}"
import type {bool} from "@rc2ts/compat";
export {SelectionContext,ty,OriginalQueryValues,EvaluationResultImpl,impl,ScrubbedTraitError,ObligationCtxt,ObligationCause,TraitErrors,Ok,EvaluationResult,OverflowError,assert,type Selection,type Engine,type Solver,type bool,type Result}
type Env<C>=ty.ParamEnv<C>&{and(value:ty.Predicate<C>):{param_env:ty.ParamEnv<C>;value:ty.Predicate<C>}}
export type PredicateObligation<C>=Base<C>&{param_env:Env<C>;format:Debug<C>}
export function clone<C>(o:PredicateObligation<C>):PredicateObligation<C>{
 return {format:o.format,cause:{...o.cause},param_env:o.param_env,predicate:o.predicate,recursion_depth:o.recursion_depth}
}
type ParamEnv<I>=I extends {solvers:Engine<infer C>["tcx"]["solvers"]}?ty.ParamEnv<C>:never
type Upcast<I,P>={upcast(cx:I):P}
export function cast<I,P>(p:P):Upcast<I,P>{
 return {upcast(cx){return convert(UpcastFrom<I,P>()).upcast(p,cx)}}
}
${d.code}
export type ContextGoal<C,P>=Goal<Engine<C>["tcx"],P>
export interface SolverDelegateEvalExt<C>{
 root_goal_may_hold_opaque_types_jank(goal:ContextGoal<C,ty.Predicate<C>>):bool
}
type Evaluation=Result<EvaluationResult,OverflowError>
export type ErrorKind<C>=Parameters<ReturnType<typeof impl<C>>["is_true_error"]>[0]
export interface InferCtxt<C> extends Selection<C>,SolverDelegateEvalExt<C>,
 Omit<Engine<C>,"evaluate_obligation_no_overflow"|"deeply_resolve_ignoring_regions"|"tcx"|"probe">{
 readonly tcx:Engine<C>["tcx"]&{at(span:bigint):{evaluate_obligation(goal:CanonicalPredicateGoal<C>):Evaluation}}
 canonicalize_query(value:ReturnType<Env<C>["and"]>,orig:OriginalQueryValues<C>):CanonicalPredicateGoal<C>
}
export abstract class InferCtxt<C>{}
import {Obligation} from "${d.debug}"
import {debug_fmt as fmt} from "@rc2ts/collections";
export interface Debug<C>{
 predicate(v:ty.Predicate<C>):fmt.Debug
 cause(v:Base<C>["cause"]):fmt.Debug
 param_env(v:ty.ParamEnv<C>):fmt.Debug
}
export function span_bug<C>(span:bigint,pattern:string,o:PredicateObligation<C>,r:typeof OverflowError.Canonical):never{
 let text=""
 const result=new Obligation<C,fmt.Debug>({
   predicate:o.format.predicate(o.predicate),
   cause:o.format.cause(o.cause),
   param_env:o.format.param_env(o.param_env),
   recursion_depth:o.recursion_depth,
 }).debug({write_str(s){text+=s;return {ok:true,value:undefined}}})
 if(!result.ok)throw result.error
 if(r.tag!==OverflowError.Canonical.tag)throw TypeError("expected canonical overflow")
 const args=[text,"Canonical"]
 let i=0
 throw Error(pattern.replace(/\\{:\\?\\}/g,()=>args[i++])+" at "+span)
}
export function checked<C>(e:object):ErrorKind<C>{
 if("tag" in e){
   if(e.tag===ScrubbedTraitError.TrueError||e.tag===ScrubbedTraitError.Ambiguity)return e as ErrorKind<C>
   if(e.tag===ScrubbedTraitError.Cycle&&"value" in e&&Array.isArray(e.value))return e as ErrorKind<C>
 }
 throw TypeError("expected scrubbed trait error")
}
`;
}

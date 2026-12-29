import {ImplicitCtxt,tls} from "../output/rustc_middle/src/ty/context/tls"
import {CompilerInput,Session} from "../src/interface"
import {debug_fmt as fmt} from "../src/collections"
const context=ImplicitCtxt.new({sess:new Session({input:CompilerInput.Str("測試.rs","fn main() {}")})})
class Word{constructor(readonly text:string){} debug(f:fmt.Formatter){return f.write_str(this.text)}}
import {InferCtxtExt} from "../output/rustc_trait_selection/src/traits/query/evaluate_obligation"
import {type InferCtxt,type Engine,type Selection,type ContextGoal as Goal,type Solver,type PredicateObligation,type ErrorKind,
  EvaluationResult as E,OverflowError,ty,TraitErrors,ScrubbedTraitError as ErrorTag,
  type OriginalQueryValues,ObligationCause} from "../output/rustc_trait_selection/src/traits/query/evaluate_obligation.api"
type C="arena"
function check(b:boolean){if(!b)throw Error("incorrect evaluation")}
let next=true,opaque=false,region=false,ambig=false,fail=false,overflow=false,nested=false
let registered=0,rolled=0,queries=0,solved=0,delegated=0
const scope={interner:"arena"} as const
const pred:PredicateObligation<C>["predicate"]={kind(){throw Error("unexpected kind")}}
const env:PredicateObligation<C>["param_env"]={
 caller_bounds(){throw Error("unexpected bounds")},
 and(value){check(value===pred);return {param_env:this,value}}
}
const obligation:PredicateObligation<C>={cause:ObligationCause.dummy<C>(),format:{predicate(x){check(x===pred);return new Word("條件🦀")},cause(c){return new Word(String(c.span))},param_env(e){check(e===env);return new Word("env")}},param_env:env,predicate:pred,recursion_depth:0}
const pass=new TraitErrors<ErrorKind<C>>(null)
const maybe=new TraitErrors<ErrorKind<C>>([{tag:ErrorTag.Ambiguity}])
const denied=new TraitErrors<ErrorKind<C>>([{tag:ErrorTag.TrueError}])
const solver:Solver<C>={
 register_predicate_obligation(cx,item){check(cx===instance&&item.predicate===pred&&item!==obligation);registered++},
 register_predicate_obligations(){throw Error("unexpected batch")},
 try_evaluate_obligations(){return fail?denied:pass},
 collect_remaining_errors(){return ambig?maybe:pass},
}
const tcx:InferCtxt<C>["tcx"]={
 solvers:{NextFulfillmentCtxt(){return solver},FulfillmentContext(){throw Error("legacy solver")}},
 TraitRef:{new(){throw Error()},upcast_from(){throw Error()}},
 ty:{ParamEnv:{empty(){throw Error()}}},
 TypingMode:{non_body_analysis(){throw Error()}},
 next_trait_solver_globally(){return next},
 infer_ctxt(){throw Error()},
 require_lang_item(){throw Error()},
 at(span){
  check(span===0n)
  return {evaluate_obligation(goal){
    check(goal.canonical.value.param_env===env&&goal.canonical.value.value===pred)
    queries++
    return overflow?{ok:false,error:OverflowError.Canonical}:{ok:true,value:E.EvaluatedToOkModuloRegions}
  }}
 }
}
class Context extends InferCtxtExt<C>{
 readonly tcx=tcx
 at=():never=>{throw Error()}
 relate_raw=():never=>{throw Error()}
 next_trait_solver(){return next}
 root_goal_may_hold_opaque_types_jank(g:Goal<C,ty.Predicate<C>>){check(this===instance);delegated++;return g.predicate===pred&&g.param_env===env}
 canonicalize_query(value:ReturnType<typeof env.and>,orig:OriginalQueryValues<C>){
   check(orig.universe_map[0]===0&&orig.var_values.length===0)
   return {canonical:{value,max_universe:0,var_kinds:[]},typing_mode:[scope] as const}
 }
 instantiate_canonical():never{throw Error()}
 probe<T>(op:(s:typeof scope)=>T):T{try{return op(scope)}finally{rolled++}}
 universe(){return 3}
 leak_check(){return {ok:true as const,value:undefined}}
 opaque_types_added_in_snapshot(s:object){check(s===scope);return opaque}
 region_constraints_added_in_snapshot(s:object){check(s===scope&&!opaque);return region}
 deeply_resolve_ignoring_regions(goal:Parameters<Selection<C>["deeply_resolve_ignoring_regions"]>[0]){return goal}
 evaluate_predicate_recursively(a:Parameters<Selection<C>["evaluate_predicate_recursively"]>[0],b:Parameters<Selection<C>["evaluate_predicate_recursively"]>[1],c:Parameters<Selection<C>["evaluate_predicate_recursively"]>[2]){
    check(a.infcx===this&&b.head===null&&c.predicate===pred)
    solved++
    return nested?{ok:false as const,error:OverflowError.Canonical}:{ok:true as const,value:E.EvaluatedToOk}
 }
}
const instance=new Context()
function run(e:E){check(instance.evaluate_obligation_no_overflow(obligation)===e)}
run(E.EvaluatedToOk)
region=true;run(E.EvaluatedToOkModuloRegions)
opaque=true;run(E.EvaluatedToOkModuloOpaqueTypes)
ambig=true;run(E.EvaluatedToAmbig)
fail=true;check(!instance.predicate_may_hold(obligation))
check(instance.predicate_may_hold_opaque_types_jank(obligation))
next=false;region=opaque=false
check(instance.predicate_must_hold_modulo_regions(obligation))
check(!instance.predicate_must_hold_considering_regions(obligation))
check(instance.predicate_may_hold_opaque_types_jank(obligation))
overflow=true;run(E.EvaluatedToOk)
nested=true
let caught=false
try{tls.enter_context(context,()=>instance.evaluate_obligation_no_overflow(obligation))}catch(e){caught=String(e)==="Error: Overflow should be caught earlier in standard query mode: Obligation(predicate=條件🦀, depth=0), Canonical at 0"}
console.log(caught,registered,rolled,queries,solved,delegated)

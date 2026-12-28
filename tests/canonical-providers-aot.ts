import {provide} from "../output/rustc_traits/src/evaluate_obligation";
import {
  type Providers,type TyCtxt,type CanonicalPredicateGoal,type InferCtxt,InferCtxtBuilder,
  ty,EvaluationResult as E,OverflowError,TraitQueryMode,DUMMY_SP
} from "../output/rustc_traits/src/evaluate_obligation.inputs";

type C="arena";
function check(ok:boolean,what:string){if(!ok)throw Error(what);}
let reads=0,fast=true,global=false,disabled=false,built=0,rolled=0,overflow=false;
let leak=false,opaque=false,regions=false,changed=false,calls=0,resolutions=0;
const mode={interner:"arena"} as const,snapshot={interner:"arena"} as const;
const self:ty.Ty<C>={
  has_trivial_sizedness(cx,k){return cx===tcx&&k===ty.SizedTraitKind.Sized&&fast;},
  kind(){return {tag:ty.TyKind.Bool};}
};
const trait:ty.TraitClause<C>={
  polarity:ty.ClausePolarity.Positive,
  self_ty(){return self;},
  def_id(){return {krate:0,index:3};},
};
const predicate:ty.Predicate<C> & {skip_binder():ty.PredicateKind<C>}={
  kind(){reads++;return this;},
  skip_binder():ty.PredicateKind<C>{
    return {tag:ty.PredicateTag.Clause,clause:{tag:ty.ClauseKind.Trait,trait_pred:trait}};
  }
};
const other:ty.Predicate<C>={kind(){throw Error("unexpected second predicate");}};
const env:ty.ParamEnv<C>={caller_bounds(){throw Error("unexpected caller bound search");}};
const input:CanonicalPredicateGoal<C>={
  canonical:{value:{value:predicate,param_env:env},max_universe:0,var_kinds:[]},
  typing_mode:[mode],
};
const engine:InferCtxt<C>={
  instantiate_canonical(span,canonical){
    check(span===DUMMY_SP,"dummy span");
    return {value: canonical.value,args:{var_values:[]}};
  },
  next_trait_solver(){return false;},
  probe(op){
    resolutions=0;
    try{return op(snapshot);}finally{rolled++;}
  },
  universe(){return 7;},
  leak_check(u,s){
    check(u===7&&s===snapshot,"snapshot identity");
    if(leak)return {ok:false,error:{}};
    return {ok:true,value:undefined};
  },
  opaque_types_added_in_snapshot(s){check(!leak&&s===snapshot,"opaque priority");return opaque;},
  region_constraints_added_in_snapshot(s){check(!leak&&!opaque&&s===snapshot,"region priority");return regions;},
  deeply_resolve_ignoring_regions(goal){
    resolutions++;
    return changed&&resolutions>1?[other,goal[1]]:goal;
  },
  evaluate_predicate_recursively(cx,stack,obligation){
    calls++;
    check(cx.query_mode===TraitQueryMode.Canonical&&cx.infcx===engine,"canonical selection");
    check(cx.freshener.infcx===cx.infcx&&cx.freshener.ty_freshen_count===0,"fresh context");
    check(stack.head===null&&stack.cache.dfn.value===0&&stack.cache.map.size===0,"empty stack");
    stack.cache.dfn.value++;
    cx.freshener.ty_freshen_count++;
    check(obligation.param_env===env&&obligation.predicate===predicate&&obligation.recursion_depth===0,"goal projection");
    check(obligation.cause.span===DUMMY_SP&&obligation.cause.code.code===null,"dummy cause");
    if(overflow)return {ok:false,error:OverflowError.Canonical};
    return {ok:true,value:E.EvaluatedToOk};
  },
};
class Builder extends InferCtxtBuilder<C>{
  build(m:typeof mode){check(m===mode,"typing mode");built++;return engine;}
}
const tcx:TyCtxt<C>={
  as_lang_item(id){return id.index===3?ty.LangItem.Sized:null;},
  infer_ctxt(){return new Builder();},
  next_trait_solver_globally(){return global;},
  disable_trait_solver_fast_paths(){return disabled;},
};
const p:Providers<C>={};
provide(p);
const run=p.evaluate_obligation!;
function expect(expected:E){
  const result=run(tcx,input);
  if(!result.ok)throw Error("overflow");
  check(result.value===expected,"evaluation "+expected);
}
expect(E.EvaluatedToOk);
check(built===1&&reads===1&&calls===0&&rolled===0,"fast path");
disabled=true;
expect(E.EvaluatedToOk);
check(reads===1&&calls===1&&rolled===1,"disable fast path");
disabled=false;fast=false;regions=true;
expect(E.EvaluatedToOkModuloRegions);
opaque=true;
expect(E.EvaluatedToOkModuloOpaqueTypes);
changed=true;
expect(E.EvaluatedToAmbig);
leak=true;
expect(E.EvaluatedToErr);
overflow=true;
const result=run(tcx,input);
check(!result.ok&&result.error===OverflowError.Canonical&&resolutions===1,"early propagation");
check(rolled===6&&calls===6&&built===7,"probe count");
global=true;
let rejected=false;
try{run(tcx,input);}catch{rejected=true;}
check(rejected&&built===7,"wrong solver rejected");

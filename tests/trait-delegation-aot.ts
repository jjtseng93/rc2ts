import {type SolverDelegate,SolverDelegateDefaults} from "../output/rustc_next_trait_solver/src/delegate";
import {SsoHashMap} from "../output/rustc_data_structures/src/sso/map.SsoHashMap";
import {ArrayVec} from "../src/linked";
import type {ty} from "../output/rustc_type_ir/src/@canonical";

const interner={
  Predicate:"P", Span:0, GenericArg:1, ParamEnv:"env", Ty:"🦀", Term:"T", OpaqueTyId:4, GenericArgs:[1], TraitAssocTermId:1, ImplId:2
};
class Inference {
  cx(){return interner;}
}
class Delegate {
  declare readonly Interner:typeof interner;
  declare readonly Infcx:Inference;
  inner=new Inference();
  deref(){return this.inner;}
}
type Method=SolverDelegate<Delegate>;
type Check<T extends true>=T;
type Reject<T extends false>=T;
export type Constraints=[
  Reject<SolverDelegateDefaults<Delegate> extends Method?true:false>,
  Check<ReturnType<Method["cx"]> extends typeof interner?true:false>,
  Reject<string extends Parameters<Method["fresh_var_for_kind"]>[1]?true:false>,
  Reject<Parameters<Method["instantiate_value"]>[2] extends Parameters<Method["instantiate_canonical_var"]>[1]?true:false>,
  Reject<ReturnType<Method["compute_goal_fast_path"]> extends ReturnType<Method["leak_check"]>?true:false>
];

// Call the trait's default bodies directly, without implementing unrelated
// solver hooks or running the specialized overrides of rustc_trait_selection.
export function verify(){
  const methods=new SolverDelegateDefaults<Delegate>(),receiver=new Delegate();
  if(methods.cx(receiver)!==interner)throw Error("deref");
  const state=methods.obtain_canonicalizer_state(receiver);
  if(state===methods.obtain_canonicalizer_state(receiver))throw Error("aliased default");
  const arr=state.sub_root_lookup_table;
  if(!(arr.value instanceof ArrayVec)||arr.capacity()!==8)throw Error("inline");
  arr.value.push([1 as ty.TyVid,7]);
  if(arr.len()!==1||arr.is_empty())throw Error("live inline");
  const table=state.variable_lookup_table,cache=state.cache;
  state.variables.push(2);
  table.insert(1,1);
  for(let i=0;i<36;i++)cache.insert("值🦀"+i,"v"+i);
  if(cache.len()!==4)throw Error("delay");
  state.clear();
  if(!arr.is_empty()||arr!==state.sub_root_lookup_table||table!==state.variable_lookup_table||
    table.len()!==0||cache!==state.cache||cache.len()!==0||state.variables.len()!==0)throw Error("clear");
  const at=SsoHashMap.with_capacity<number,number>(8);
  if(at.capacity()!==8)throw Error("capacity");
  const large=SsoHashMap.with_capacity<ty.TyVid,number>(129);
  if(large.value instanceof ArrayVec||large.capacity()<129)throw Error("heap");
  large.value.insert(1 as ty.TyVid,5);
  if(large.is_empty()||large.len()!==1)throw Error("live heap");
  state.sub_root_lookup_table=large;
  table.reserve(129);
  for(let i=0;i<200;i++)cache.insert("蟹"+i,"🦀");
  state.clear();
  if(state.sub_root_lookup_table===large||state.variable_lookup_table===table||state.cache===cache)throw Error("replace");
  if(state.sub_root_lookup_table.capacity()!==8||state.variable_lookup_table.capacity()!==0||state.cache.capacity()!==0)throw Error("reset");
  large.clear();
  if(large.len()!==0||large.capacity()<129)throw Error("preserve capacity");
  methods.release_canonicalizer_state(receiver,state);
}
if(import.meta.main)verify();

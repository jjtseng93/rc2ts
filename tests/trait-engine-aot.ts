import {exercise as query} from "./bound-queries-aot";
import {impl,ScrubbedTraitError as ErrorKind,TraitErrors,TraitEngine} from "../output/rustc_infer/src/traits/engine";
import type {InferCtxt,PredicateObligation} from "../output/rustc_infer/src/traits/engine.api";
import {ObligationCause} from "../output/rustc_middle/src/traits/mod.cause";

type C=1;
class Solver extends TraitEngine<C,string>{
  all:PredicateObligation<C>[]=[];
  rounds=0;
  collected=0;
  register_predicate_obligation(_cx:InferCtxt<C>,item:PredicateObligation<C>){this.all.push(item)}
  pending_obligations(){return this.all}
  has_pending_obligations(){return this.all.length>0}
  drain_stalled_obligations_for_coroutines(){const old=this.all;this.all=[];return old}
  try_evaluate_obligations(){
    return new TraitErrors<string>(this.rounds++===0?null:["錯誤"]);
  }
  collect_remaining_errors(){
    this.collected++;
    return new TraitErrors<string>(["疑義"]);
  }
}
class Exact {
  constructor(readonly values:string[]){}
  len(){return this.values.length}
  collect(){return this.values}
}

export function exercise(){
  const {infcx:cx,target,env,id}=query();
  const cause=ObligationCause.dummy<C>(),solver=new Solver();
  solver.register_bound(cx,env,target,{krate:0,index:id},cause);
  const result=solver.pending_obligations()[0];
  if(result.cause!==cause||result.param_env!==env||result.predicate!==target||result.recursion_depth!==0)throw Error("predicate");
  solver.register_predicate_obligations(cx,[result,result]);
  const a=solver.pending_obligations_potentially_referencing_sub_root(cx,2).length;
  const b=solver.pending_obligations_potentially_referencing_float_infer(cx).length;
  const x=solver.evaluate_obligations_error_on_ambiguity(cx);
  const y=solver.evaluate_obligations_error_on_ambiguity(cx);
  const f=impl<C>();
  const cycle={tag:ErrorKind.Cycle as const,value:solver.drain_stalled_obligations_for_coroutines()};
  f.try_report_errors(cx,[cycle]);
  const kinds=[f.is_true_error({tag:ErrorKind.TrueError}),f.is_true_error({tag:ErrorKind.Ambiguity}),f.is_true_error(cycle)];
  const empty=TraitErrors.from_iter(new Exact([])),nonempty=TraitErrors.from_iter(new Exact(["a","b"]));
  const initial=[empty.len(),empty.no_errors(),empty.as_slice().length,empty.as_mut_slice().length,empty.into_thin_vec().length];
  empty.push("🦀");empty.push("test");empty.as_mut_slice().splice(1,1,"新");
  return [a,b,x.as_slice()[0],y.as_slice()[0],solver.collected,kinds.join(","),initial.join(","),empty.has_errors(),empty.len(),
    [...empty.iter()].join(""),[...nonempty.into_iter()].join("")].join(":");
}

if(import.meta.main)console.log(exercise());

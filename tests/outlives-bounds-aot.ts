import {into_iter,type IntoIter} from "../src/host-api";
import {InferCtxtExt,type OutlivesBound} from "../output/rustc_trait_selection/src/traits/outlives_bounds";
import type {InferCtxt,ParamEnv,ImpliedOutlivesBounds} from "../output/rustc_trait_selection/src/traits/@outlives_bounds";
import {OriginalQueryValues,QueryRegionConstraints} from "../output/rustc_middle/src/infer/canonical.regions";
import {VisibleForLeakCheck} from "../output/rustc_type_ir/src/solve/mod.VisibleForLeakCheck.enum";
import type {ObligationCause} from "../output/rustc_middle/src/traits/mod.cause";
import type {LocalDefId} from "../output/rustc_middle/src/traits/mod.cause.inputs";

interface Ctx {
  GenericArg:string;
  Region:number;
  ConstraintCategory:number;
  SolverRegionConstraint:bigint;
  ParamEnvAnd:Input;
  CanonicalInput:Input;
  CanonicalResponse:Input;
  NoSolution:string;
  TypeError:string;
  Ty:Type;
  ParamTy:string;
  AliasTy:Type;
  Certainty:boolean;
  PredicateObligation:number;
}
class Type {
  constructor(readonly name:string){}
  has_non_region_infer(){return this.name==="infer";}
}
class Input {
  constructor(readonly ty:Type){}
}
class Env implements ParamEnv<Ctx>{
  and(input:ImpliedOutlivesBounds<Ctx>){return new Input(input.ty);}
}
class Bound {
  readonly tag="RegionSubParam";
  constructor(readonly data:[number,string],readonly skip:boolean){}
  has_placeholders(){return this.skip;}
}
class Solver {
  constructor(readonly truth:boolean){}
  is_true(){return this.truth;}
  with_spans(span:bigint){return span;}
}
class Response {
  readonly ok=true;
  constructor(readonly value:Input){}
}
class Instantiation {
  readonly ok=true;
  constructor(readonly value:{value:{bounds:OutlivesBound<Ctx>[];certainty:boolean};obligations:number[]}){}
}
class Queries {
  count=0;
  def_span(id:LocalDefId){
    if(id.local_def_index!==42)throw Error("wrong owner");
    return 123n;
  }
  implied_outlives_bounds(input:{canonical:Input;disable_implied_bounds_hack:boolean}){
    this.count++;
    if(!input.disable_implied_bounds_hack)throw Error("missing argument");
    if(input.canonical.ty.name==="no")return {ok:false as const,value:null,error:"no"};
    return new Response(input.canonical);
  }
}
class Inference implements InferCtxt<Ctx>{
  tcx=new Queries();
  order="";
  deeply_resolve_via_unification_table(ty:Type){return ty.name==="?"?new Type("蟹🦀"):ty;}
  canonicalize_query(input:Input,state:OriginalQueryValues<Ctx>){
    if(state.universe_map.length!==1||state.universe_map[0]!==0||state.var_values.length)throw Error("bad default");
    state.var_values.push(input.ty.name);
    return input;
  }
  instantiate_nll_query_response_and_region_obligations(cause:ObligationCause<Ctx>,env:ParamEnv<Ctx>,values:OriginalQueryValues<Ctx>,
    response:Input,constraints:QueryRegionConstraints<Ctx>){
    const name=response.ty.name;
    if(values.var_values[0]!==name||cause.span!==123n||cause.body_def_id.local_def_index!==0||!constraints.is_empty())
      throw Error("bad instantiation");
    if(name==="fail")return {ok:false as const,value:null,error:"fail"};
    if(name!=="empty"){
      constraints.constraints.push({constraint:{tag:"Outlives",predicate:["T",4]},category:1,visible_for_leak_check:VisibleForLeakCheck.Yes});
      constraints.constraints.push({constraint:{tag:"Eq",predicate:[1,2]},category:2,visible_for_leak_check:VisibleForLeakCheck.Unreachable});
      constraints.solver_constraints=new Solver(false);
    }
    const bounds:OutlivesBound<Ctx>[]=[new Bound([0,"placeholder"],true),new Bound([1,name],false)];
    return new Instantiation({value:{bounds,certainty:false},obligations:name==="unexpected"?[1]:[]});
  }
  register_solver_region_constraint(c:bigint,visibility:VisibleForLeakCheck){
    if(c!==123n||visibility!==VisibleForLeakCheck.No)throw Error("bad solver constraint");
    this.order+="s";
  }
  register_outlives_constraint(p:readonly [string,number],visibility:VisibleForLeakCheck,cause:ObligationCause<Ctx>){
    if(p[0]!=="T"||p[1]!==4||visibility!==VisibleForLeakCheck.Yes||cause.body_def_id.local_def_index!==42)throw Error("outlives");
    this.order+="o";
  }
  register_region_eq_constraint(p:readonly [number,number],visibility:VisibleForLeakCheck,cause:ObligationCause<Ctx>){
    if(p[0]!==1||p[1]!==2||visibility!==VisibleForLeakCheck.Unreachable||cause.span!==123n||cause.code.code!==null)throw Error("eq");
    this.order+="e";
  }
}
type Reject<T extends false>=T;
export type Bad=[
  Reject<Parameters<Inference["register_outlives_constraint"]>[0] extends Parameters<Inference["register_region_eq_constraint"]>[0]?true:false>,
  Reject<string extends Parameters<InferCtxt<Ctx>["register_solver_region_constraint"]>[0]?true:false>,
  Reject<Type extends OutlivesBound<Ctx>?true:false>,
];
export function inspect(name:string){
  const cx=new Inference();
  return InferCtxtExt.implied_bounds_tys<Ctx,IntoIter<Type>>(cx,{local_def_index:42},new Env(),into_iter([new Type(name)]),true).next();
}
export function verify(){
  const cx=new Inference();
  const stream=InferCtxtExt.implied_bounds_tys<Ctx,IntoIter<Type>>(cx,{local_def_index:42},new Env(),
    into_iter([new Type("no"),new Type("fail"),new Type("?"),new Type("empty")]),true);
  if(cx.tcx.count!==0)throw Error("eager iterator");
  const a=stream.next();
  if(!a||a.tag!=="RegionSubParam"||a.data[1]!=="蟹🦀"||Number(cx.tcx.count)!==3||cx.order!=="soe")throw Error("first result");
  const b=stream.next();
  if(!b||b.tag!=="RegionSubParam"||b.data[1]!=="empty"||Number(cx.tcx.count)!==4||stream.next()!==null||cx.order!=="soe")
    throw Error("second result");
  const constraints=new QueryRegionConstraints<Ctx>();
  constraints.assumptions.push(["T",9]);
  if(constraints.is_empty())throw Error("assumptions ignored");
}
if(import.meta.main)verify();

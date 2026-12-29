import type {TyCtxt} from "../output/rustc_hir_typeck/src/typeck_root_ctxt.api";
import {ItemLocalId} from "../src/hir-id";
import {provide as common} from "../output/rustc_ty_utils/src/common_traits";
import {provide as structural} from "../output/rustc_ty_utils/src/structural_match";
import type {Providers as Common} from "../output/rustc_ty_utils/src/common_traits.types";
import type {Providers as Structural} from "../output/rustc_ty_utils/src/structural_match.types";
import {relate_types,sub_types} from "../output/rustc_const_eval/src/util/compare_types";
import {EvaluationResult as E} from "../output/rustc_middle/src/traits/select";
import {type InferCtxt,type Solver,type TypingEnv,
  type TraitRef,Variance,DefineOpaqueTypes,LangItem,TraitErrors}
  from "../output/rustc_trait_selection/src/traits/engine.bounds";

type C=1;
class Registry implements Common,Structural{
  untouched="測試🦀";
  declare is_copy_raw: Common["is_copy_raw"];
  declare is_use_cloned_raw: Common["is_use_cloned_raw"];
  declare is_sized_raw: Common["is_sized_raw"];
  declare is_freeze_raw: Common["is_freeze_raw"];
  declare is_unsafe_unpin_raw: Common["is_unsafe_unpin_raw"];
  declare is_unpin_raw: Common["is_unpin_raw"];
  declare is_async_drop_raw: Common["is_async_drop_raw"];
  declare has_structural_eq_impl: Structural["has_structural_eq_impl"];
}
class Value{
  readonly interner=1;
  constructor(readonly label:string){}
}
function need(value:boolean,why:string){if(!value)throw Error(why);}
export function exercise(){
  const calls:string[]=[],items:LangItem[]=[];
  const src=new Value("甲"),dst=new Value("乙"),param_env={caller_bounds(){return [];}};
  const mode={kind:"Typeck"},env:TypingEnv<C>={typing_mode(){return mode;},param_env};
  const query={typing_env:env,value:src};
  let next=false,global=false,fail=0,register=0,resolve=0,changed=false;
  let result:E=E.EvaluatedToOk;
  let variance=Variance.Covariant;
  const pass=new TraitErrors<object>(null),errors=new TraitErrors<object>([{message:"ambiguous"}]);
  const id={local_def_index:34},owner={def_id:id},mod=[{local_def_index:2}] as const,opaque=[id];
  let sink:((span:bigint)=>void)|undefined;
  const solver:Solver<C>={
    register_predicate_obligation(cx,ob){
      if(sink){need(cx===infcx,"inference");sink(ob.cause.span);return;}
      need(cx===infcx&&ob.predicate===src&&ob.recursion_depth===0&&ob.param_env===param_env&&ob.cause.span===0n,"obligation");
      register++;calls.push("register");
    },
    register_predicate_obligations(cx,obs){
      need(cx===infcx&&obs.length===1&&obs[0].predicate===src&&obs[0].cause.span===0n,"batch");
      calls.push("batch");
    },
    try_evaluate_obligations(cx){need(cx===infcx,"solve");calls.push("evaluate");return fail===2?errors:pass;},
    collect_remaining_errors(cx){need(cx===infcx,"finish");calls.push("remaining");return fail===3?errors:pass;}
  };
  const solved:TraitRef<C>={upcast(cx){need(cx===tcx,"upcast");return src;}};
  const tcx:TyCtxt<C>={
    parent_module_from_def_id(key){need(key===id,"root");calls.push("mod");return mod;},
    local_def_id_to_hir_id(key){need(key===id,"owner");calls.push("hir");return {owner,local_id:ItemLocalId.ZERO};},
    opaque_types_and_coroutines_defined_by(key){need(key===id,"opaque");calls.push("opaque");return opaque;},
    solvers:{
      NextFulfillmentCtxt(cx){need(cx===infcx,"next");calls.push("next");return solver;},
      FulfillmentContext(cx){need(cx===infcx,"old");calls.push("old");return solver;}
    },
    TraitRef:{
      new(cx,id,args){
        need(cx===tcx&&id.index===items[items.length-1]&&args.length===1&&args[0]===src,"trait args");return solved;
      },
      upcast_from(from,cx){return from.upcast(cx);}
    },
    TypingMode:{non_body_analysis(){return mode;}},
    ty:{ParamEnv:{empty(){return param_env;}}},
    infer_ctxt(){calls.push("infer");return builder;},
    next_trait_solver_globally(){return global;},
    require_lang_item(id,span){need(span===0n,"span");items.push(id);return {krate:0,index:id};}
  };
  const builder={
    in_hir_typeck(){calls.push("hir_typeck");return this;},
    ignoring_regions(){calls.push("ignore");return this;},
    build_with_typing_env(e:TypingEnv<C>){need(e===env,"env");return {infcx,param_env};},
    build(typing:typeof mode){
      if("defining_opaque_types_and_generators" in typing){
        need(typing.kind==="Typeck"&&typing.defining_opaque_types_and_generators===opaque,"typeck mode");
        calls.push("build");
      }else need(typing===mode,"mode");
      return infcx;
    }
  };
  const infcx:InferCtxt<C>={
    tcx,next_trait_solver(){return next;},
    at(cause,bounds){
      need(bounds===param_env,"bounds");
      return {normalize(value){
        calls.push(value.value===src?"src":"dst");
        const obligation={cause,param_env,predicate:src,recursion_depth:0};
        return {value:value.value,obligations:[obligation]};
      }};
    },
    relate_raw(cause,bounds,define,expected,v,actual){
      need(define===DefineOpaqueTypes.Yes&&v===variance&&bounds===param_env&&expected===src&&actual===dst,"relate");
      calls.push("relate");
      if(fail===1)return {ok:false,error:dst};
      const obligation={cause,param_env,predicate:src,recursion_depth:0};
      return {ok:true,value:{value:undefined,obligations:[obligation]}};
    },
    evaluate_obligation_no_overflow(ob){
      need(ob.predicate===src&&ob.param_env===param_env&&ob.cause.span===0n&&ob.recursion_depth===0,"evaluation");
      calls.push("check");return result;
    },
    deeply_resolve_ignoring_regions(goal){
      resolve++;calls.push("resolve");
      return changed&&resolve%2===0?[dst,goal[1]]:goal;
    },
    probe(f){calls.push("enter");try{return f({});}finally{calls.push("exit");}}
  };
  const p=new Registry();
  common(p);structural(p);
  function events(expected:string){need(calls.join(",")===expected,expected+" / "+calls.join(","));calls.length=0;}
  need(p.untouched==="測試🦀","provider update");
  need(sub_types(tcx,env,src,src),"reflexive");
  events("");
  need(sub_types(tcx,env,src,dst),"covariant");
  events("infer,ignore,old,src,batch,dst,batch,relate,batch,evaluate,remaining");
  next=true;variance=Variance.Contravariant;
  for(fail=1;fail<=3;fail++){
    need(!relate_types(tcx,env,variance,src,dst),"relation failure");
    events("infer,ignore,next,src,batch,dst,batch,relate"+(fail===1?"":fail===2?",batch,evaluate":",batch,evaluate,remaining"));
  }
  fail=0;
  need(p.has_structural_eq_impl(tcx,src),"structural");
  events("infer,next,register,evaluate,remaining");
  fail=3;
  need(!p.has_structural_eq_impl(tcx,src),"structural ambiguity");
  events("infer,next,register,evaluate,remaining");
  fail=0;next=false;
  need(p.is_copy_raw(tcx,query),"copy");
  result=E.EvaluatedToOkModuloRegions;
  need(p.is_use_cloned_raw(tcx,query),"cloned");
  result=E.EvaluatedToErr;
  need(!p.is_sized_raw(tcx,query),"sized");
  events("infer,ignore,check,infer,ignore,check,infer,ignore,check");
  result=E.EvaluatedToAmbig;
  need(p.is_freeze_raw(tcx,query),"ambiguous");
  events("infer,ignore,check,resolve,enter,old,register,evaluate,remaining,resolve,exit");
  changed=true;
  need(!p.is_unsafe_unpin_raw(tcx,query),"inference changed");
  events("infer,ignore,check,resolve,enter,old,register,evaluate,remaining,resolve,exit");
  next=true;changed=false;
  need(!p.is_unpin_raw(tcx,query),"no probe");
  events("infer,ignore,check");
  next=false;fail=2;
  need(!p.is_async_drop_raw(tcx,query),"failed fallback");
  events("infer,ignore,check,resolve,enter,old,register,evaluate,exit");
  need(items.join(",")===[LangItem.StructuralPeq,LangItem.StructuralPeq,LangItem.Copy,LangItem.UseCloned,
    LangItem.Sized,LangItem.Freeze,LangItem.UnsafeUnpin,LangItem.Unpin,LangItem.AsyncDrop].join(","),"items");
  need(register===5&&resolve===5,"fallback counts");
  global=true;
  let caught=false;
  try{sub_types(tcx,env,src,dst);}catch{caught=true;}
  need(caught,"solver mismatch");
  function setup(useNext:boolean,register:(span:bigint)=>void){global=next=useNext;sink=register;calls.length=0;}
  return {body:{tcx,id,mod,owner,calls,setup},infcx,target:src,env:param_env,id:items[items.length-1]};
}
exercise();

import {ThinVec} from "../src/snapshot";
import {Vec as Ids} from "../src/collection-ordered";
import {impl} from "../output/rustc_type_ir/src/inherent.kind";
import type {Ty} from "../output/rustc_type_ir/src/@inherent";
import {MaybeInfo} from "../output/rustc_type_ir/src/solve/mod.certainty";
import {RerunCondition as R,ComputeGoalFastPathOutcome as O,GoalStalledOnOpaques as P,SucceededInErased as S} from "../output/rustc_type_ir/src/solve/mod.stalled";
import {OpaqueTypeStorageEntries} from "../output/rustc_infer/src/infer/opaque_types/table";
import {compute_goal_fast_path,compute_goal_fast_path_cold,rerunning_stalled_goal_may_make_progress as rerun,inlined_rerunning_stalled_goal_may_make_progress as direct} from "../output/rustc_next_trait_solver/src/solve/eval_ctxt/fast_path";
import {RerunDecision as Decision,should_rerun_after_erased_canonicalization as decide} from "../output/rustc_next_trait_solver/src/solve/eval_ctxt/mod.rerun";
import type {Goal,GoalStalledOn,GoalStalledOnOpaques,TyOrConstInferVar,TypingMode,OpaqueTypeKey,SolverDelegate,ComputeGoalFastPathOutcome} from "../output/rustc_next_trait_solver/src/solve/eval_ctxt/@fast_path";

export class Value implements Ty {
    constructor(public shape:ReturnType<Ty["kind"]>){}
    kind(){return this.shape;}
}
export type Ctx={
    Ty:Value;Span:bigint;ParamEnv:number;Predicate:string;
    LocalDefIds:readonly number[];LocalOpaqueTyId:number;GenericArgs:string;
};
export class State implements GoalStalledOn{
    stalled_vars=ThinVec.new<TyOrConstInferVar>();
    sub_roots=Ids.new<number>();
    stalled_maybe_info=MaybeInfo.AMBIGUOUS;
    opaques:GoalStalledOnOpaques={tag:P.No};
}
export class Delegate implements SolverDelegate<Ctx>{
    mode:TypingMode<Ctx>={tag:"Typeck",defining_opaque_types_and_generators:[]};
    entries=new OpaqueTypeStorageEntries(3,1);
    types:[OpaqueTypeKey<Ctx>,Value][]=[];
    changes=0;
    roots=0;
    lookups=0;
    blocked=false;
    result:ComputeGoalFastPathOutcome={tag:O.NoFastPath};
    calls=0;
    deref(){return this;}
    disable_trait_solver_fast_paths(){return this.blocked;}
    ty_or_const_infer_var_changed(value:TyOrConstInferVar){this.changes++;return value.data===5;}
    is_sub_unification_table_root_var(vid:number){this.roots++;return vid!==4;}
    opaque_types_storage_num_entries(){return this.entries;}
    typing_mode_raw(){return this.mode;}
    clone_opaque_types_lookup_table(){this.lookups++;return this.types.slice();}
    compute_goal_fast_path(goal:Goal<Ctx,string>,span:bigint){
        if(goal.predicate!=="🐦"||span!==8n)throw Error("forwarded arguments");
        this.calls++;
        return this.result;
    }
}

export function verify(){
    const d=new Delegate(),state=new State();
    const value=new Value({tag:"Infer",value:{tag:"TyVar"}});
    if(!impl.is_ty_var(value)||impl.is_ty_error(value)||impl.is_fn_ptr(value))throw Error("inference");
    if(!impl.is_ty_error(new Value({tag:"Error"}))||!impl.is_fn_ptr(new Value({tag:"FnPtr"})))throw Error("error or pointer");
    if(!impl.is_integral(new Value({tag:"Infer",value:{tag:"IntVar"}}))||impl.is_integral(value))throw Error("integral");
    if(!impl.is_floating_point(new Value({tag:"Float"}))||impl.is_floating_point(value))throw Error("float");
    if(rerun<Ctx>(d,null).tag!=="MayMakeProgress")throw Error("missing state");
    const same=direct<Ctx>(d,state);
    if(same.tag!=="WontMakeProgress"||same.data!==state.stalled_maybe_info)throw Error("lost stall info");
    state.stalled_vars.push({tag:"Ty",data:5});
    state.stalled_vars.push({tag:"Const",data:1});
    state.sub_roots.push(4);
    if(rerun<Ctx>(d,state).tag!=="MayMakeProgress"||Number(d.changes)!==1||Number(d.roots)!==0)throw Error("change");
    state.stalled_vars.clear();
    if(rerun<Ctx>(d,state).tag!=="MayMakeProgress"||Number(d.roots)!==1)throw Error("roots");
    state.sub_roots.pop();
    state.opaques={tag:P.Yes,num_opaques_in_storage:3,previously_succeeded_in_erased:{tag:S.No}};
    if(rerun<Ctx>(d,state).tag!=="WontMakeProgress")throw Error("count");
    state.opaques={tag:P.Yes,num_opaques_in_storage:4,previously_succeeded_in_erased:{tag:S.No}};
    if(rerun<Ctx>(d,state).tag!=="MayMakeProgress")throw Error("opaques");
    const accessed_opaques={reason:null,rerun:R.AnyOpaqueHasInferAsHidden};
    state.opaques={tag:P.Yes,num_opaques_in_storage:4,previously_succeeded_in_erased:{tag:S.Yes,accessed_opaques}};
    d.types.push([{def_id:2,args:"中"},new Value({tag:"Bool"})]);
    if(rerun<Ctx>(d,state).tag!=="WontMakeProgress")throw Error("valid erased result");
    d.types.push([{def_id:3,args:"🐂"},value]);
    if(rerun<Ctx>(d,state).tag!=="MayMakeProgress"||d.lookups!==2)throw Error("invalid erased result");
    if(decide<Ctx>(accessed_opaques,{tag:"ErasedNotCoherence",data:null},[])!==Decision.EagerlyPropagateToParent)throw Error("parent");
    const goal={predicate:"🐦",param_env:2};
    if(compute_goal_fast_path_cold<Ctx>(d,goal,8n)!==null)throw Error("no fast path");
    d.result={tag:O.TriviallyHolds};
    const yes=compute_goal_fast_path<Ctx>(d,goal,8n);
    if(!yes||yes.goal!==goal||yes.has_changed!=="No"||yes.stalled_on!==null||yes.certainty.tag!=="Yes")throw Error("trivial");
    d.result={tag:O.TriviallyStalled,stalled_on:state};
    const maybe=compute_goal_fast_path_cold<Ctx>(d,goal,8n);
    if(!maybe||maybe.goal!==goal||maybe.stalled_on!==state||maybe.certainty.tag!=="Maybe")throw Error("stalled");
    d.blocked=true;
    if(compute_goal_fast_path<Ctx>(d,goal,8n)!==null||d.calls!==3||rerun<Ctx>(d,state).tag!=="MayMakeProgress")throw Error("disabled");
}
if(import.meta.main)verify();

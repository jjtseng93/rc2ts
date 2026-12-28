import {Alias,Constant,Clause,Cx,Delegate,Id,Predicate,Request,Solver,Term} from "./free-alias-aot";
import {impl} from "../output/rustc_next_trait_solver/src/solve/project_goals/mod";
import type {EvalCtxt,Goal,GoalEvaluation,NestedNormalizationGoals,ProjectionClause,QueryResultOrRerunNonErased} from "../output/rustc_next_trait_solver/src/solve/project_goals/@mod";
import {normalize_free_alias} from "../output/rustc_next_trait_solver/src/solve/project_goals/free_alias";
import {normalize_inherent_associated_term} from "../output/rustc_next_trait_solver/src/solve/project_goals/inherent";
import {impl as anon} from "../output/rustc_next_trait_solver/src/solve/project_goals/anon_const";

import type {QueryResultOrRerunNonErased as Response} from "../output/rustc_type_ir/src/solve/mod.QueryResultOrRerunNonErased.input";
import type {ty,Goal as BaseGoal} from "../output/rustc_next_trait_solver/src/solve/project_goals/@free_alias";
import {GoalSource} from "../output/rustc_type_ir/src/solve/mod.GoalSource.enum";
import {MaybeCause,OpaqueTypesJank,StalledOnCoroutines} from "../output/rustc_type_ir/src/solve/mod.certainty";

type Query=Goal<Cx,ProjectionClause<Cx>>;
type Result=QueryResultOrRerunNonErased<Cx>;
// The generic anonymous-constant consumer uses opaque, nominal input
// contracts. These are the concrete values that cross that boundary.
interface Answer extends Response<Cx> {}
class Answer { constructor(readonly result:Result){} }
class Projection extends Request implements Query {
    readonly selected=new Predicate(new Clause("select"));
    override with(cx:Cx,c:Clause|{alias:ProjectionClause<Cx>["projection_term"];term:string}){
        if(!("alias" in c))return super.with(cx,c);
        if(c.alias!==this.predicate.projection_term||c.term!=="?新")throw Error("inference term");
        cx.trace+="w";
        return this.selected;
    }
}
class Dispatch extends Solver implements EvalCtxt<Delegate,Cx> {
    readonly first=new Predicate(new Clause("1"));
    readonly second=new Predicate(new Clause("2"));
    constructor(fail:string,readonly expected:Predicate,readonly visitOpaque:(goal:Query)=>Result){super(fail)}
    normalize_free_alias(goal:Query){return normalize_free_alias(this,goal)}
    normalize_inherent_associated_term(goal:Query){return normalize_inherent_associated_term(this,goal)}
    normalize_opaque_type(goal:Query){return this.visitOpaque(goal)}
    normalize_anon_const(goal:Query){
        const projection_term=goal.predicate.projection_term;
        if(!(projection_term instanceof Alias))throw Error("anonymous constant required");
        const adapter=anon<Delegate,Cx>({evaluate_const:(env,alias,x,ct)=>{
            if(alias!==projection_term||!(ct instanceof Constant))throw Error("alias identity");
            return new Answer(this.evaluate_const(env,projection_term,x,ct))
        }});
        const answer=adapter.normalize_anon_const({param_env:goal.param_env,predicate:{projection_term,term:goal.predicate.term}});
        if(!(answer instanceof Answer))throw Error("foreign result");
        return answer.result;
    }
    next_term_infer_of_alias_kind(alias:ProjectionClause<Cx>["projection_term"]){
        if(alias.kind.tag!=="ProjectionTy"&&alias.kind.tag!=="ProjectionConst")throw Error("not a projection");
        this.cx().trace+="n";return "?新"
    }
    evaluate_goal_raw(source:GoalSource,goal:BaseGoal<Cx,Clause>){
        if(source!==GoalSource.Normalization||goal!==this.expected)throw Error("selection");
        const items:NestedNormalizationGoals<Cx>=[{s:GoalSource.Misc,g:this.first},{s:GoalSource.Normalization,g:this.second}];
        this.cx().trace+="r";
        if(this.fail==="r")return {ok:false,error:{tag:"NoSolution",data:{tag:"NoSolution"}}} as const;
        const value:{ok:true;NestedNormalizationGoals:NestedNormalizationGoals<Cx>;GoalEvaluation:GoalEvaluation<Cx>}={
            ok:true,NestedNormalizationGoals:items,GoalEvaluation:{goal,certainty:{tag:"Yes"},has_changed:"No",stalled_on:null}
        };
        return value;
    }
    readonly inspect={make_canonical_response:(c:{tag:"Yes"}|{tag:"Maybe";data:unknown})=>{
        if(c.tag!=="Maybe"||!c.data||typeof c.data!=="object"||
           !("cause" in c.data)||c.data.cause!==MaybeCause.Ambiguity||
           !("opaque_types_jank" in c.data)||c.data.opaque_types_jank!==OpaqueTypesJank.AllGood||
           !("stalled_on_coroutines" in c.data)||c.data.stalled_on_coroutines!==StalledOnCoroutines.No)throw Error("probe certainty");
        this.cx().trace+="i";
    }};
    override eq(env:string,lhs:string|Term,rhs:string|Term){
        if(rhs!=="?新")return super.eq(env,lhs,rhs);
        if(env!=="param"||lhs!=="期望")throw Error("constraint");
        return this.run("e",undefined);
    }
    add_goal(source:GoalSource,goal:BaseGoal<Cx,Clause>){
        const step=source===GoalSource.Misc?"1":"2";
        if(goal!==(step==="1"?this.first:this.second))throw Error("goal order");
        return this.run(step,undefined);
    }
}

type Kind=ty.AliasTermKind<Cx>["tag"];
export function check(tag:Kind,term:string,fail:string,trace:string){
    const kind={tag,def_id:new Id(0)};
    const alias=new Alias(kind);
    if(tag==="InherentConstImpl")alias.args="I🦀";
    const request=new Projection({projection_term:alias,term});
    // opaque_types is a separate, borrowed method. Inject a known
    // failure to verify forwarding without claiming to normalize it.
    const failure={ok:false,error:{tag:"NoSolution",data:{tag:"NoSolution"}}} as const;
    const cx=new Dispatch(fail,request.selected,goal=>{
        if(goal!==request||tag!=="OpaqueTy")throw Error("opaque forwarding");
        return failure;
    });
    const result=impl<Delegate,Cx>(cx).compute_projection_goal(request);
    if(tag==="OpaqueTy"&&result!==failure)throw Error("opaque result identity");
    if(result.ok!==!fail||cx.cx().trace!==trace)throw Error(tag+" "+fail+" "+cx.cx().trace);
}
export function verify(){
    check("ProjectionTy","期望","","nwrie12y");
    check("ProjectionConst","期望","","nwrie12y");
    check("ProjectionTy","期望","r","nwr");
    check("ProjectionTy","期望","e","nwrie");
    check("ProjectionTy","期望","1","nwrie1");
    check("ProjectionTy","期望","2","nwrie12");
    check("ProjectionTy","期望","y","nwrie12y");
    check("FreeTy","type0蟹🦀","","cwwainpey");
    check("FreeConst","ctfe","","cwwagty");
    check("InherentTy","type0I🦀","","hisrcwwainey");
    check("InherentConstSelf","ctfe","","hisrcwwagdty");
    check("InherentConstImpl","ctfe","","cwwagdty");
    check("AnonConst","ctfe","","ty");
    check("OpaqueTy","","opaque","");
}
if(import.meta.main)verify();

import {ObligationCause} from "../output/rustc_middle/src/traits/mod.cause";
import {projection_term_to_infer} from "../output/rustc_infer/src/infer/projection";
import type {AliasTerm,DefId,InferCtxt,Obligation,Predicate,Span,Term} from "../output/rustc_infer/src/infer/@projection";

function check(value:boolean){if(!value)throw Error("unexpected projection");}

export function project(events:string[],isType:boolean,escaping:number,newSolver:boolean){
  const span={} as Span,def={} as DefId,param={caller_bounds(){return []}},cause=ObligationCause.dummy<1>(),predicate={} as Predicate<1>;
  const term:Term<1>={has_escaping_bound_vars(){events.push("term");return escaping===2;}};
  const alias:AliasTerm<1>={
    expect_projection_def_id(){events.push("id");return def;},
    kind:{is_type(){events.push("kind");return isType;}},
    has_escaping_bound_vars(){events.push("alias");return escaping===1;},
  };
  const ctx:InferCtxt<1>={
    next_trait_solver(){events.push("solver");return newSolver;},
    tcx:{
      BoundVarKinds:[],
      def_span(key){check(key===def);events.push("span");return span;},
      mk_predicate(from){
        const p=from.value.Clause.Projection;
        check(from.bound_vars.length===0&&p.projection_term===alias&&p.term===term);
        events.push("intern");return predicate;
      },
    },
    next_ty_var(value){
      check(value===span);events.push("ty");return new Ty(events,term);
    },
    next_const_var(value){
      check(value===span);events.push("const");return new Const(events,term);
    },
  };
  const obligations:Obligation<1,Predicate<1>>[]=[];
  const result=projection_term_to_infer(ctx,param,alias,cause,17,obligations);
  check(obligations.length===1&&result===term);
  const item=obligations[0];
  check(item.cause===cause&&item.param_env===param&&item.recursion_depth===17&&item.predicate===predicate);
}

class Ty{
  constructor(readonly events:string[],readonly term:Term<1>){}
  into(){this.events.push("into-ty");return this.term;}
}
class Const{
  constructor(readonly events:string[],readonly term:Term<1>){}
  into(){this.events.push("into-const");return this.term;}
}
if(import.meta.main){
  const events:string[]=[];
  project(events,true,0,false);
  project(events,false,0,false);
  console.log(events.join(" "));
}

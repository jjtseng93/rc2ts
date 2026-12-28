import {ObligationCause} from "../output/rustc_middle/src/traits/mod.cause";
import {QueryTypeOp,type_op_prove_predicate_with_cause} from "../output/rustc_trait_selection/src/traits/query/type_op/prove_predicate";
import type * as api from "../output/rustc_trait_selection/src/traits/query/type_op/prove_predicate.imports";
import {LangItem,PredicateTag,ClauseKind,ClausePolarity,TyKind,SizedTraitKind,type PredicateKind,type TraitClause,type Ty} from "../output/rustc_trait_selection/src/traits/util.ty";
import {onTrace} from "../src/flow";

type C="arena";
type Key=api.ParamEnvAnd<C,api.ProvePredicate<C>>;
const input={query:"🦀"} as unknown as api.CanonicalQueryInput<C,Key>;
const response={value:[]} as unknown as api.CanonicalQueryResponse<C,[]>;
let queried=0;
const tcx:api.TyCtxt<C>={
  type_op_prove_predicate(key){
    if(input!==key)throw Error("query");
    return {ok:true,value:response};
  },
  as_lang_item(id){
    queried++;
    return id.index===1?LangItem.Sized:id.index===2?LangItem.MetaSized:null;
  },
};
let trace="";
const off=onTrace(event=>trace+=event.pattern);
const op=QueryTypeOp<C>(),infcx={tcx};
let kindCalls=0;
class Predicate {
  constructor(readonly inner:PredicateKind<C>){}
  kind(){kindCalls++;return this;}
  skip_binder(){return this.inner;}
}
class SelfTy implements Ty<C>{
  constructor(readonly tag:TyKind,readonly trivial:SizedTraitKind|null=null){}
  has_trivial_sizedness(cx:tycx,k:SizedTraitKind){
    if(cx!==tcx)throw Error("context");
    return k===this.trivial;
  }
  kind(){return {tag:this.tag};}
}
type tycx=api.ty.TyCtxt<C>;
class Clause implements TraitClause<C>{
  constructor(readonly self:SelfTy,readonly id:number,readonly polarity=ClausePolarity.Positive){}
  def_id(){return {krate:0,index:this.id};}
  self_ty(){return this.self;}
  skip_binder(){if(this.id===0)throw Error("visited after match");return this;}
}
class Bounds{
  visits=0;
  constructor(readonly self:SelfTy,readonly clauses:Clause[]){}
  caller_bounds(){this.visits++;return this;}
  trait_clauses(cx:tycx){if(cx!==tcx)throw Error("bounds context");return this;}
  with_polarity(p:ClausePolarity){if(p!==ClausePolarity.Positive)throw Error("polarity");return this;}
  with_self_ty(t:Ty<C>){if(t!==this.self)throw Error("self");return this;}
  iter(){return this.clauses;}
}
let count=0;
function prove(inner:PredicateKind<C>,bounds:Bounds,expected:boolean,reads:number){
  const key:Key={value:{predicate:new Predicate(inner)},param_env:bounds};
  kindCalls=0;
  const result=op.try_fast_path(infcx,key);
  if((result!==null)!==expected||kindCalls!==reads)throw Error("wrong result or eager binder read");
  count++;
  return key;
}
function trait(c:Clause,expect:boolean,visit:number,ids:number[]=[]){
  const bounds=new Bounds(c.self,ids.map(id=>new Clause(c.self,id)));
  const key=prove({tag:PredicateTag.Clause,clause:{tag:ClauseKind.Trait,trait_pred:c}},bounds,expect,expect?1:2);
  if(bounds.visits!==visit)throw Error("caller bounds");
  return key;
}
const known=new SelfTy(TyKind.Bool,SizedTraitKind.Sized),param=new SelfTy(TyKind.Param);
trait(new Clause(known,1,ClausePolarity.Negative),false,0);
if(queried!==0)throw Error("negative polarity");
trait(new Clause(known,3),false,0);
trait(new Clause(known,1),true,0);
off();
if(trace!=="fast path -- trivial sizedness")throw Error("missing trace");
trait(new Clause(known,2),false,0);
trait(new Clause(new SelfTy(TyKind.Bool,SizedTraitKind.MetaSized),2),true,0);
trait(new Clause(param,1),false,1,[2]);
trait(new Clause(param,1),true,1,[2,1,0]);
const key=trait(new Clause(new SelfTy(TyKind.Placeholder),2),true,1,[2,0]);
const env=new Bounds(param,[]);
for(const pass of [true,false])prove({tag:PredicateTag.Clause,clause:{tag:ClauseKind.WellFormed,term:{is_trivially_wf(cx){return pass&&cx===tcx;}}}},env,pass,2);
prove({tag:PredicateTag.Ambiguous},env,false,2);
prove({tag:PredicateTag.Clause,clause:{tag:ClauseKind.Projection}},env,false,2);
const result=op.perform_query(tcx,input);
if(!result.ok||result.value!==response)throw Error("query forwarding");
const cause=ObligationCause.dummy<C>();
let registered=0;
type_op_prove_predicate_with_cause({infcx,register_obligation(o){
  if(o.recursion_depth!==0||o.cause!==cause||o.param_env!==key.param_env||o.predicate!==key.value.predicate)
    throw Error("obligation");
  registered++;
}},key,cause);
console.log(count,registered);

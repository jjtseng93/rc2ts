import {TypeRelation} from "./relation";
import { assemble_impl_candidates } from "../output/rustc_next_trait_solver/src/solve/assembly/mod.partial";
import { select_in_new_trait_solver, type Select } from "../output/rustc_trait_selection/src/solve/select.partial";
import { Ty,  Generics, substitute } from "./generic-types";

export class Impl {
  constructor(readonly id:number,readonly trait:string,readonly target:Ty,readonly params:Generics,
    readonly associated=new Map<string,Ty>(),readonly methods=new Map<string,string>()){}
  get args(){return [this.target];}
  skip_binder(){return this;}
}
export class TraitRef {
  constructor(readonly identText:string,readonly args:Ty[]){}
  trait_ref(_:Registry){return this;}
}
class Cause {constructor(readonly span:string){}}
export class Obligation {constructor(readonly cause:Cause,readonly predicate:TraitRef,readonly param_env:string){}}
export class Registry {
  impls:Impl[]=[];
  impl_trait_ref(i:number){const imp=this.impls.at(i);if(!(imp instanceof Impl))throw Error("impl");return imp;}
  impl_is_default(_:number){return false;}
  specializes(_other:number,_victim:number){return false;} // no unstable specialization
  for_each_impl_reject_via_simplified_and_ground_self_ty(ref:TraitRef,f:(id:number)=>void){
    for(const imp of this.impls)if(imp.trait===ref.identText)f(imp.id);
  }
}
export class Candidate {
  constructor(readonly owner:Goal,readonly impl:Impl,readonly env:Map<string,Ty>){}
  goal(){return this.owner;}
  kind(){if(!(this.impl instanceof Impl))throw Error("impl");return this.impl.id;}
  result(){return this;}
  is_ok(){return true;} // only successful nested goals reach the candidate list
}
class Candidates {
  data:Candidate[]=[];
  retain(f:(c:Candidate)=>boolean){const kept:Candidate[]=[];for(let i=0;i<this.data.length;i++){const c=this.data[i];if(f(c))kept.push(c);}this.data=kept;}
  is_empty(){return !this.data.length;}
  len(){return this.data.length;}
  indices(){return this.data.map((_,i)=>i);}
  get(i:number){const c=this.data.at(i);if(!(c instanceof Candidate))throw Error("candidate");return c;}
  swap_remove(i:number){
    const last=this.data.pop()!;
    if(i<this.data.length)this.data.splice(i,1,last);
  }
  into_iter(){return this;}
  next(){return this;}
  unwrap(){return this.data[0];}
}
export class Goal {
  list=new Candidates();
  constructor(readonly tcx:Registry,readonly param_env:string,readonly predicate:TraitRef){}
  static new(cx:Registry,env:string,predicate:TraitRef){return new Goal(cx,env,predicate);}
  candidates(){return this.list;}
  infcx(){return this;}
}
export const SelectionError={
  Unimplemented(span:string,g:Goal){
    const t=g.predicate.args.at(0);if(!(t instanceof Ty))throw Error("trait ref");return TypeError("E0277 "+t.typeKey()+" does not implement "+g.predicate.identText+" at "+span);
  }
};
export function to_selection(_:string,c:Candidate){return c;}
class Selection {
  constructor(readonly c:Candidate|null,readonly error?:Error){}
  break_value(){return this;}
  unwrap(){if(this.error)throw this.error;return this.c;}
}
export function Ok(c:Candidate|null){return new Selection(c);}
export function Err(e:Error){return new Selection(null,e);}
export const ControlFlow={Break(s:Selection){return s;}};
export const Certainty={Yes:true};
export class DeepRejectCtxt {
  static relate_rigid_infer(_:Registry){return new DeepRejectCtxt();}
  args_may_unify(a:Ty[],b:Ty[]){
    return a.length===b.length&&(!b[0].args.length||a[0].identText===b[0].identText);
  }
}
export class EvalCtxt {
  active=new Set<string>();
  constructor(readonly tcx=new Registry()){}
  cx(){return this.tcx;}
  visit_proof_tree(goal:Goal,visitor:Select){
    assemble_impl_candidates(this,goal,goal.list.data);
    return visitor.visit_goal(goal);
  }
  select(t:Ty,trait:string,span:string):Candidate{
    const key=trait+":"+t.typeKey();
    if(this.active.has(key)||this.active.size>=128)throw TypeError("E0275 overflow "+key);
    this.active.add(key);
    try{
      const found=select_in_new_trait_solver(this,new Obligation(new Cause(span),new TraitRef(trait,[t]),span));
      if(!found)throw TypeError("E0283 ambiguous implementation "+key);
      return found;
    }finally{this.active.delete(key);}
  }
  prove(p:Ty,span:string){
    const t=p.args[0];
    if(p.identText==="Copy"&&/^(bool|[iu](8|16|32|size))$/.test(t.identText))return;
    const c=this.select(t,p.identText,span);
    for(const eq of p.args.slice(1)){
      const actual=c.impl.associated.get(eq.identText);
      if(!actual||!eq.args.length)throw TypeError("E0220 unknown associated type "+eq.identText);
      new TypeRelation().relate(eq.args[0],substitute(actual,c.env));
    }
  }
}
class Nested {
  constructor(readonly cx:EvalCtxt,readonly bounds:Ty[],readonly span:string){}
  evaluate_added_goals_and_make_canonical_response(yes:boolean){
    for(const b of this.bounds)this.cx.prove(b,this.span);
    return yes;
  }
}
export const G={
  consider_impl_candidate(cx:EvalCtxt,goal:Goal,ref:TraitRef,id:number,check:(ecx:Nested)=>boolean){
    const imp=cx.tcx.impl_trait_ref(id),rel=new TypeRelation(),ps=imp.params;
    const vars:Ty[]=[];for(const p of ps.params)vars.push(rel.variable(p.identText));
    try{
      rel.relate(substitute(imp.target,ps.env(vars)),ref.args[0]);
      const args:Ty[]=[];for(let i=0;i<vars.length;i++)args.push(rel.resolve(vars[i]));
      const nested=new Nested(cx,ps.clauses_of("").instantiate(ps,args),goal.param_env);
      if(check(nested))return new Candidate(goal,imp,ps.env(args));
    }catch(e){
      if(!(e instanceof TypeError)||!/E(0308|0277|0107) /.test(String(e)))throw e;
    }
    return null;
  }
};

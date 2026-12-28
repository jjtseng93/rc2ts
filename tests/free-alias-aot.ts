import {normalize_inherent_associated_term} from "../output/rustc_next_trait_solver/src/solve/project_goals/inherent";
import type {EvalCtxt as Inherent,ty as ih} from "../output/rustc_next_trait_solver/src/solve/project_goals/@inherent";
import {normalize_free_alias} from "../output/rustc_next_trait_solver/src/solve/project_goals/free_alias";
import type {Certainty,EvalCtxt,Goal,Interner,ty} from "../output/rustc_next_trait_solver/src/solve/project_goals/@free_alias";
import {Unnormalized} from "../output/rustc_type_ir/src/unnormalized.constructors";
import {GoalSource} from "../output/rustc_type_ir/src/solve/mod.GoalSource.enum";

export class Id {
  constructor(readonly id:number){}
  into(){return this.id;}
  debug(){return String(this.id);}
}
export class Term {
  constructor(readonly value:string){}
  into(){return this.value;}
}
class Binder {
  constructor(readonly value:string){}
  instantiate(cx:Cx,args:string){
    cx.trace+="i";
    return Unnormalized.new<Cx,Term>(new Term(this.value+args));
  }
}
export class Clause { constructor(readonly name:string){} }
class Clauses {
  constructor(readonly id:number){}
  iter_instantiated(cx:Cx,args:string){
    cx.trace+="c";
    const a=new Clause("a"+args),b=new Clause("b"+this.id);
    cx.clauses.push(a,b);
    return [Unnormalized.new_wip<Cx,Clause>(a),Unnormalized.new_wip<Cx,Clause>(b)];
  }
}
export class Cx implements Interner<Cx> {
  declare readonly Predicate:Clause;
  declare readonly Span:number;
  declare readonly GenericArg:string;
  declare readonly ParamEnv:string;
  declare readonly Ty:Term;
  declare readonly Term:string;
  declare readonly Const:Term;
  declare readonly GenericArgs:string;
  declare readonly TraitAssocTermId:Id;
  declare readonly ImplId:Id;
  declare readonly DefId:number;
  declare readonly Clause:Clause;
  declare readonly FreeTermAliasId:Id;
  declare readonly InherentAssocTermId:Id;
  declare readonly TraitAssocTyId:Id;
  declare readonly InherentAssocTyId:Id;
  declare readonly OpaqueTyId:Id;
  declare readonly FreeTyAliasId:Id;
  declare readonly AnonConstId:Id;
  declare readonly TraitAssocConstId:Id;
  declare readonly FreeConstAliasId:Id;
  declare readonly InherentAssocConstId:Id;
  trace="";
  clauses:Clause[]=[];
  goals:Predicate[]=[];
  inherent_alias_term_parent(id:Id){this.trace+="h";return new Id(id.id+10);}
  debug_assert_alias_term_args_compatible(kind:ty.AliasTermKind<Cx>,args:string){
    if(kind.tag!=="InherentConstImpl"||args!=="I🦀")throw Error("expected rebased args");
    this.trace+="d";
  }
  clauses_of(id:number){return new Clauses(id);}
  type_of(id:number){return new Binder("type"+id);}
  const_of_item(alias:ty.AliasConstKind<Cx>){
    if(alias.tag!=="Free"&&alias.tag!=="InherentImpl")throw Error("wrong const");
    return alias.def_id.id===0?null:new Binder("const"+alias.def_id.id);
  }
}
import type {AliasConst} from "../output/rustc_type_ir/src/ty/alias.AliasConst.input";
export interface Constant extends AliasConst<Cx> {}
export class Constant {
  constructor(readonly args:string,readonly kind:ty.AliasConstKind<Cx>){}
}
export class Alias implements ty.AliasTerm<Cx> {
  args="蟹🦀";
  constructor(readonly kind:ty.AliasTermKind<Cx>){}
  expect_inherent_def_id(){return this.kind.def_id;}
  self_ty(){return new Term("type"+(this.kind.def_id.id+10)+"I");}
  rebase_inherent_args_onto_impl(args:string,cx:Cx){cx.trace+="r";return args+this.args.slice(1);}
  expect_free_def_id(){return this.kind.def_id;}
  expect_ct(){return new Constant(this.args,{tag:this.kind.tag==="AnonConst"?"Anon":"Free",def_id:this.kind.def_id});}
}
export class Request implements Goal<Cx,ty.ProjectionClause<Cx>> {
  param_env="param";
  constructor(readonly predicate:{projection_term:Alias;term:string}){}
  with(cx:Cx,clause:Clause):Predicate{
    cx.trace+="w";
    if(clause!==cx.clauses[cx.goals.length])throw Error("wrong clause");
    const goal=new Predicate(clause);
    cx.goals.push(goal);
    return goal;
  }
}
export class Predicate implements Goal<Cx,Clause> {
  param_env="param";
  constructor(readonly predicate:Clause){}
  with(cx:Cx,clause:Clause):Predicate{return new Predicate(clause);}
}
class Inference {
  constructor(readonly value:Cx){}
  cx(){return this.value;}
}
export class Delegate {
  declare readonly Interner:Cx;
  declare readonly Infcx:Inference;
  constructor(readonly inner:Inference){}
  deref(){return this.inner;}
}
type Fallible<T>={ok:true;value:T}|{ok:false;error:{tag:"NoSolution";data:{tag:"NoSolution"}}};
const failure={ok:false,error:{tag:"NoSolution",data:{tag:"NoSolution"}}} as const;
export class Solver implements EvalCtxt<Delegate,Cx>,Inherent<Cx,Delegate>{
  delegate=new Delegate(new Inference(new Cx()));
  constructor(readonly fail:string){}
  cx(){return this.delegate.deref().cx();}
  run<T>(step:string,value:T):Fallible<T>{
    this.cx().trace+=step;
    return step===this.fail?failure:{ok:true,value};
  }
  add_goals(source:GoalSource,goals:Iterable<Goal<Cx,Clause>>){
    if(source!==GoalSource.Misc)throw Error("wrong source");
    let i=0;
    for(const goal of goals)if(goal!==this.cx().goals[i++])throw Error("wrong mapped goal");
    if(i!==2||!this.cx().clauses[0].name.endsWith("🦀"))throw Error("lost goals");
    return this.run("a",undefined);
  }
  normalize<T extends Term>(env:string,value:Unnormalized<Cx,T>){
    if(env!=="param")throw Error("wrong env");
    return this.run("n",value.value);
  }
  try_evaluate_added_goals():Fallible<Certainty>{return this.run<Certainty>("g",{tag:"Yes"});}
  push_const_arg_has_type_goal(env:string,alias:ih.Term<Cx>,term:string){
    if(env!=="param"||!term.endsWith(alias.args))throw Error("lost arguments");
    return this.run("p",undefined);
  }
  fresh_args_for_item(id:number){if(id<10)throw Error("missing parent");return "I";}
  eq(env:string,lhs:string|Term,rhs:string|Term){
    if(lhs instanceof Term&&rhs instanceof Term){
      if(lhs.value!==rhs.value)throw Error("wrong self type");
      return this.run("s",undefined);
    }
    if(env!=="param"||lhs!==rhs)throw Error("unexpected term");
    return this.run("e",undefined);
  }
  evaluate_const(env:string,alias:ih.Term<Cx>,expected:string,ct:ty.AliasConst<Cx>){
    if(ct.args!==alias.args||env!=="param"||expected!=="ctfe"||ct.kind.def_id.id!==0)throw Error("bad CTFE");
    if(ct.kind.tag!==(alias.kind.tag==="FreeConst"?"Free":alias.kind.tag==="AnonConst"?"Anon":"InherentImpl"))throw Error("wrong CTFE kind");
    this.cx().trace+="t";
    return this.evaluate_added_goals_and_make_canonical_response({tag:"Yes"});
  }
  evaluate_added_goals_and_make_canonical_response(certainty:Certainty){
    if(certainty.tag!=="Yes")throw Error("unexpected certainty");
    return this.run("y",{value:{certainty,var_values:"",var_values_is_identity:"Yes" as const,external_constraints:[]},
      max_universe:0,var_kinds:[]});
  }
}
type Reject<T extends false>=T;
export type Bad=[
  Reject<number extends ty.AliasTermKind<Cx>["def_id"]?true:false>,
  Reject<Predicate extends Goal<Cx,ty.ProjectionClause<Cx>>?true:false>,
  Reject<Unnormalized<Cx,Id> extends Unnormalized<Cx,Term>?true:false>
];
function check(tag:"FreeTy"|"FreeConst"|"InherentTy"|"InherentConstSelf"|"InherentConstImpl",id:number,term:string,fail:string,trace:string){
  const solver=new Solver(fail);
  const projection_term=new Alias({tag,def_id:new Id(id)});
  if(tag==="InherentConstImpl")projection_term.args="I🦀";
  const request=new Request({projection_term,term});
  const result=tag==="FreeTy"||tag==="FreeConst"?normalize_free_alias(solver,request):normalize_inherent_associated_term(solver,request);
  if(result.ok!==!fail||(!result.ok&&result!==failure)||solver.cx().trace!==trace)
    throw Error("unexpected result at "+fail+" trace "+solver.cx().trace);
}
export function verify(){
  check("FreeTy",2,"type2蟹🦀","","cwwainpey");
  check("FreeConst",3,"const3蟹🦀","","cwwainpey");
  check("FreeConst",0,"ctfe","","cwwagty");
  check("FreeTy",2,"","a","cwwa");
  check("FreeConst",3,"","n","cwwain");
  check("FreeConst",3,"","p","cwwainp");
  check("FreeTy",2,"type2蟹🦀","e","cwwainpe");
  check("FreeConst",0,"","g","cwwag");
  check("FreeConst",0,"ctfe","y","cwwagty");
  check("InherentTy",2,"type2I🦀","","hisrcwwainey");
  check("InherentConstSelf",3,"const3I🦀","","hisrcwwaindpey");
  check("InherentConstImpl",3,"const3I🦀","","cwwaindpey");
  check("InherentConstSelf",0,"ctfe","","hisrcwwagdty");
  check("InherentConstImpl",0,"ctfe","","cwwagdty");
  check("InherentConstImpl",0,"","g","cwwag");
  check("InherentTy",2,"","s","his");
  check("InherentConstSelf",3,"","p","hisrcwwaindp");
}
if(import.meta.main)verify();

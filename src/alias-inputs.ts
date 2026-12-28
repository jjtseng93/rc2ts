// Borrowed associated types and method surfaces of the goal solver. These
// are input contracts, not stand-ins for running the solver by itself.
import {inherentInputs,termConstructor} from "./alias-terms";
import {bind,read} from "./choice-head";
import {definition} from "./expansion-bridge";
import {parts} from "./item-syntax";
import {signature} from "./lint-handler";
import {members} from "./receiver-types";
import {memberName,typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {need} from "./traversal-model";
import {markedValues} from "./type-visitation";

export function getter(owner:RecordScope,name:string){
  const getters=[];
  for(const {row} of owner.source().implementations){
    const i=row.indexOf("{");
    if(!bind(row.slice(0,i),"impl<I:Interner,T>Unnormalized<I,T>"))continue;
    for(const m of members(row,i)){
      const p=bind(m.row,"pub fn @get(self)->T{self.@field}");
      if(p&&p.get[0]===name)getters.push(memberName(p.field[0]));
    }
  }
  need(getters.length===1&&getters[0]==="value","expected transparent marker getter "+name);
  return getters[0];
}

function aliasKinds(owner:RecordScope,name:string,ids:Set<string>){
  const d=owner.source().items.get(name);
  need(d&&d.row[d.start]==="enum","expected alias enum "+name);
  const open=d.row.indexOf("{");
  read(d.row.slice(d.start,open),"enum "+name+"<I:Interner>");
  return parts(d.row.slice(open+1,-1),true).map(row=>{
    const a=read(row,"@variant{def_id:I::@id}");
    const id=typeName(a.id[0]);ids.add(id);
    return '    | { tag:"'+typeName(a.variant[0])+'"; def_id:I["'+id+'"] }';
  }).join("\n");
}

export function aliasInputs(ctx:RecordIndex,debug?:boolean){
  const s=ctx.scope,ir="rustc_type_ir",solve=ir+"::solve";
  need(s.find(["ty"])?.owner.id===ir,"type IR");
  const cx=definition(s,"Interner","trait",ir+"::interner");
  const marker=definition(s,"Unnormalized","struct",ir+"::unnormalized");
  const evalCtx=definition(s,"EvalCtxt","struct","rustc_next_trait_solver::solve::eval_ctxt");
  const delegate=definition(s,"SolverDelegate","trait","rustc_next_trait_solver::delegate");
  need(ctx.load(delegate)?.includes("export type SolverDelegate<"),"translated solver delegate");
  const inputs=ctx.relative(delegate).replace(/[^/]+$/,"@delegate");
  const goals=definition(s,"Goal","struct",solve);
  definition(s,"GoalSource","enum",solve);
  definition(s,"Certainty","enum",solve);
  definition(s,"QueryResultOrRerunNonErased","type",solve);
  const pred=definition(s,"ty::ProjectionClause","struct",ir+"::predicate");
  const term=definition(s,"ty::AliasTermKind","enum",ir+"::term_kind");
  const con=definition(s,"ty::AliasConstKind","enum",ir+"::const_kind");
  const alias=definition(s,"ty::AliasTerm","type",ir+"::ty::alias");
  const binder=definition(s,"ty::EarlyBinder","struct",ir+"::binder");
  const source=ctx.typeImport(s,["GoalSource"]);
  signature(goals,"pub type QueryResultOrRerunNonErased<I>=Result<CanonicalResponse<I>,NoSolutionOrRerunNonErased>;");
  signature(goals,"pub type CanonicalResponse<I>=Canonical<I,Response<I>>;");
  signature(goals,"pub struct Response<I:Interner>{pub certainty:Certainty,pub var_values:I::GenericArgs,pub var_values_is_identity:IsIdentity,pub external_constraints:I::ExternalConstraints,}");
  signature(goals,"pub enum IsIdentity{No,ModuloRegions,Yes,}");
  signature(goals,"pub enum Certainty{Yes,Maybe(MaybeInfo),}");
  signature(goals,"pub enum NoSolutionOrRerunNonErased{NoSolution(NoSolution),RerunNonErased(RerunNonErased),}");
  signature(goals,"pub struct Goal<I:Interner,P>{pub param_env:I::ParamEnv,pub predicate:P,}");
  signature(goals,"pub fn with<Q>(self,cx:I,predicate:impl Upcast<I,Q>)->Goal<I,Q>");
  signature(pred,"pub struct ProjectionClause<I:Interner>{pub projection_term:ty::AliasTerm<I>,pub term:I::Term,}");
  signature(alias,"pub type AliasTerm<I>=Alias<I,AliasTermKind<I>>;");
  signature(alias,"pub type AliasConst<I>=Alias<I,AliasConstKind<I>>;");
  signature(term,"pub fn expect_ct(self)->ty::AliasConst<I>");
  signature(term,"pub fn expect_free_def_id(self)->I::FreeTermAliasId");
  signature(term,"FreeTy{def_id:I::FreeTyAliasId}");
  signature(term,"FreeConst{def_id:I::FreeConstAliasId}");
  signature(con,"Free{def_id:I::FreeConstAliasId}");
  signature(cx,"fn type_of(self,def_id:Self::DefId)->ty::EarlyBinder<Self,Self::Ty>;");
  signature(cx,"fn const_of_item(self,alias:ty::AliasConstKind<Self>,)->Option<ty::EarlyBinder<Self,Const<Self>>>;");
  signature(cx,"fn clauses_of(self,def_id:Self::DefId,)->ty::EarlyBinder<Self,impl IntoIterator<Item=Self::Clause>>;");
  signature(binder,"pub fn iter_instantiated<A>(self,cx:I,args:A)->IterInstantiated<I,Iter,A>");
  signature(binder,"pub fn instantiate<A>(self,cx:I,args:A)->Unnormalized<I,T>");
  signature(evalCtx,"pub struct EvalCtxt<'a,D,I=<D as SolverDelegate>::Interner>where D:SolverDelegate<Interner=I>,I:Interner,{delegate:&'a D,");
  signature(evalCtx,"pub(super)fn cx(&self)->I");
  signature(evalCtx,"pub(super)fn add_goals(&mut self,source:GoalSource,goals:impl IntoIterator<Item=Goal<I,I::Predicate>>,)->Result<(),NoSolutionOrRerunNonErased>");
  signature(evalCtx,"pub(super)fn normalize<T:TypeFoldable<I>>(&mut self,param_env:I::ParamEnv,value:ty::Unnormalized<I,T>,)->Result<T,NoSolutionOrRerunNonErased>");
  signature(evalCtx,"pub(super)fn try_evaluate_added_goals(&mut self,)->Result<Certainty,NoSolutionOrRerunNonErased>");
  signature(evalCtx,"pub(super)fn evaluate_const(&mut self,param_env:I::ParamEnv,projection_term:ty::AliasTerm<I>,expected_term:I::Term,alias_const:ty::AliasConst<I>,)->QueryResultOrRerunNonErased<I>");
  const select=evalCtx.parent?.()?.child("select_assoc_candidate");
  need(select?.find(["EvalCtxt"])?.owner.id===evalCtx.id,"selection context");
  signature(select,"pub fn push_const_arg_has_type_goal(&mut self,param_env:I::ParamEnv,alias:ty::AliasTerm<I>,term:I::Term,)->Result<(),NoSolutionOrRerunNonErased>");
  signature(evalCtx,"pub(super)fn eq<T:Relate<I>>(&mut self,param_env:I::ParamEnv,lhs:T,rhs:T,)->Result<(),NoSolutionOrRerunNonErased>");
  signature(evalCtx,"pub(in crate::solve)fn evaluate_added_goals_and_make_canonical_response(&mut self,shallow_certainty:Certainty,)->QueryResultOrRerunNonErased<I>");
  const ids=new Set<string>();
  const terms=aliasKinds(term,"AliasTermKind",ids),consts=aliasKinds(con,"AliasConstKind",ids);
  const ctor=debug===undefined?undefined:termConstructor(ctx,term,terms,ids,debug);
  if(ctor){
    inherentInputs(s,cx,evalCtx,term,con);
    ids.add("ImplId");
    ids.add("InherentAssocTermId");
  }else ids.add("FreeTermAliasId");
  const inherent=definition(cx,"SpecificDefId","trait",ir+"::inherent");
  signature(inherent,"pub trait SpecificDefId<I:Interner,Local=<I as Interner>::LocalDefId>:DefId<I,Local>+Into<I::DefId>");
  signature(inherent,"pub trait DefId<I:Interner,Local=<I as Interner>::LocalDefId>:Copy+Debug");
  for(const id of ids)signature(cx,"type "+id+":SpecificDefId<Self");
  const m=markedValues(marker,"new_wip"),spec=ctx.provide(marker,"constructors",m.ts);
  return {source,marker,ctor,inputs:ctx.inputs(s,`import type { Ctx, Interner as Base, Result as BaseResult } from "${inputs}";
import type { Unnormalized } from "${spec}";
import type { GoalSource } from "${source}";

${ctor?`// Private conversion result. Keep each tuple slot in a stable property
// on both arms. e is the error result, k is the kind and a is the argument list.
export type Result<T extends [unknown,unknown], E> =
    | {e:null;k:T[0];a:T[1]}
    | {e:{ok:false;error:E};k:null;a:null};
`:""}export type SolverDelegate<I> = Ctx & { readonly Interner:I };
export type Certainty = {tag:"Yes"} | {tag:"Maybe";data:unknown};
declare const privateField: unique symbol;
export type NoSolutionOrRerunNonErased =
    | {tag:"NoSolution";data:{tag:"NoSolution"}}
    | {tag:"RerunNonErased";data:{readonly [privateField]:void}};
export type Fallible<T> = BaseResult<T,NoSolutionOrRerunNonErased>;
export type QueryResultOrRerunNonErased<I extends Interner<I>> = Fallible<{
    value:{certainty:Certainty;var_values:I["GenericArgs"];var_values_is_identity:"No"|"ModuloRegions"|"Yes";external_constraints:unknown};
    max_universe:number;
    var_kinds:unknown;
}>;
export interface Into<T> { into():T }
export interface Iter<T> extends Iterable<T> { map<U>(operation:(item:T)=>U):Iter<U> }
export interface EarlyBinder<I extends Interner<I>,T> {
    instantiate(cx:I,args:I["GenericArgs"]):Unnormalized<I,T>;
}
export interface Interner<I extends Interner<I>> extends Base {
    readonly DefId:unknown;
    readonly Clause:unknown;
    readonly Ty:Into<I["Term"]>;
    readonly Const:Into<I["Term"]>;
${[...ids].map(k=>'    readonly '+k+':Into<I["DefId"]> & {debug():string};').join("\n")}
${ctor?`    inherent_alias_term_parent(def_id:I["InherentAssocTermId"]):I["ImplId"];
    debug_assert_alias_term_args_compatible(kind:ty.AliasTermKind<I>,args:I["GenericArgs"]):void;
`:""}    clauses_of(id:I["DefId"]):{iter_instantiated(cx:I,args:I["GenericArgs"]):Iter<Unnormalized<I,I["Clause"]>>};
    type_of(id:I["DefId"]):EarlyBinder<I,I["Ty"]>;
    const_of_item(alias:ty.AliasConstKind<I>):EarlyBinder<I,I["Const"]>|null;
}
export namespace ty {
    type AliasTermKind<I extends Interner<I>> =${ctor?' import("'+ctor.spec+'").AliasTermKind<I>':"\n"+terms};
    type AliasConstKind<I extends Interner<I>> =
${consts};
    interface AliasConst<I extends Interner<I>> { kind:AliasConstKind<I>;args:I["GenericArgs"]${ctor?";_use_alias_new_instead?:undefined":""} }
    interface Term<I extends Interner<I>> { kind:AliasTermKind<I>;args:I["GenericArgs"] }
    interface AliasTerm<I extends Interner<I>> extends Term<I> {
${ctor?`        expect_inherent_def_id():I["InherentAssocTermId"];
        self_ty():I["Ty"];
        rebase_inherent_args_onto_impl(args:I["GenericArgs"],cx:I):I["GenericArgs"];`:`        expect_free_def_id():I["FreeTermAliasId"];
        expect_ct():AliasConst<I>;`}
    }
    interface ProjectionClause<I extends Interner<I>> { projection_term:AliasTerm<I>;term:I["Term"] }
}
export interface Goal<I extends Interner<I>,P> {
    param_env:I["ParamEnv"];
    predicate:P;
    with(cx:I,clause:I["Clause"]):Goal<I,I["Predicate"]>;
}
export interface EvalCtxt<${ctor?"I extends Interner<I>,D extends SolverDelegate<I> = SolverDelegate<I>":"D extends SolverDelegate<I>,I extends Interner<I>"}> {
    readonly delegate:D;
    cx():I;
    add_goals(source:GoalSource,goals:Iterable<Goal<I,I["Predicate"]>>):Fallible<void>;
    normalize<T extends I["Ty"]|I["Const"]>(env:I["ParamEnv"],value:Unnormalized<I,T>):Fallible<T>;
    try_evaluate_added_goals():Fallible<Certainty>;
    evaluate_const(env:I["ParamEnv"],alias:ty.${ctor?"Term":"AliasTerm"}<I>,expected:I["Term"],ct:ty.AliasConst<I>):QueryResultOrRerunNonErased<I>;
    push_const_arg_has_type_goal(env:I["ParamEnv"],alias:ty.${ctor?"Term":"AliasTerm"}<I>,term:I["Term"]):Fallible<void>;
${ctor?`    fresh_args_for_item(id:I["DefId"]):I["GenericArgs"];
    eq(env:I["ParamEnv"],lhs:I["Ty"],rhs:I["Ty"]):Fallible<void>;
`:""}    eq(env:I["ParamEnv"],lhs:I["Term"],rhs:I["Term"]):Fallible<void>;
    evaluate_added_goals_and_make_canonical_response(certainty:Certainty):QueryResultOrRerunNonErased<I>;
}
`)};
}

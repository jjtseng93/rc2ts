// An associated term solver builds a typed SelectAssocCandidate and a
// probe response. Resolve both at their original declaration sites.
import {bind,read} from "./choice-head";
import {definition} from "./expansion-bridge";
import {parts} from "./item-syntax";
import {signature,variantTags} from "./lint-handler";
import {members} from "./receiver-types";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

export function ambiguous(ctx:RecordIndex,s:RecordScope){
  const info="pub struct MaybeInfo{pub cause:MaybeCause,pub opaque_types_jank:OpaqueTypesJank,pub stalled_on_coroutines:StalledOnCoroutines,}";
  const initial=`impl MaybeInfo{pub const AMBIGUOUS:MaybeInfo=MaybeInfo{
    cause:MaybeCause::Ambiguity,opaque_types_jank:OpaqueTypesJank::AllGood,stalled_on_coroutines:StalledOnCoroutines::No,
  };`;
  const jank="pub enum OpaqueTypesJank{AllGood,ErrorIfRigidSelfTy,}";
  const stalled="pub enum StalledOnCoroutines{Yes,No,}";
  const value="impl Certainty{pub const AMBIGUOUS:Certainty=Certainty::Maybe(MaybeInfo::AMBIGUOUS);";
  for(const part of [info,initial,jank,stalled,value])signature(s,part);
  signature(s,"pub enum Certainty{Yes,Maybe(MaybeInfo),}");
  const cause="pub enum MaybeCause{Ambiguity,Overflow{suggest_increasing_limit:bool,keep_constraints:bool},}";
  signature(s,cause);
  const rust=[info,initial+"}",jank,stalled,value+"}",cause].join("\n");
  const ts=`export interface MaybeInfo {
    cause: MaybeCause;
    opaque_types_jank: OpaqueTypesJank;
    stalled_on_coroutines: StalledOnCoroutines;
}
export const MaybeInfo = class {
    static get AMBIGUOUS(): MaybeInfo {
        return {
            cause: MaybeCause.Ambiguity,
            opaque_types_jank: OpaqueTypesJank.AllGood,
            stalled_on_coroutines: StalledOnCoroutines.No,
        }
    }
};
${variantTags(s,"OpaqueTypesJank")}
${variantTags(s,"StalledOnCoroutines")}
export class Certainty {
    static get AMBIGUOUS() { return { tag:"Maybe", data:MaybeInfo.AMBIGUOUS } as const }
};
${variantTags(s,"MaybeCause","Cause")}
export type MaybeCause = Cause.Ambiguity | { tag:Cause.Overflow; suggest_increasing_limit:boolean; keep_constraints:boolean };
export const MaybeCause = Cause;
`;
  const report=checkSimilarity(s.id+"::AMBIGUOUS",rust,ts);
  return {rust,ts,report,spec:ctx.provide(s,"certainty",ts)};
}

// Keep private module methods on the received EvalCtxt. Each target is
// checked by its own impl, including the delegate's associated interner.
export const planHead="impl<D,I>EvalCtxt<'_,D>where D:SolverDelegate<Interner=I>,I:Interner,";
function solverMethod(child:RecordScope,cx:RecordScope){
  definition(child,"EvalCtxt","struct",cx.id);
  definition(child,"SolverDelegate","trait","rustc_next_trait_solver::delegate");
  definition(child,"Interner","trait","rustc_type_ir::interner");
  definition(child,"Goal","struct","rustc_type_ir::solve");
  definition(child,"QueryResultOrRerunNonErased","type","rustc_type_ir::solve");
  definition(child,"ty::ProjectionClause","struct","rustc_type_ir::predicate");
  const found=[];
  for(const {row} of child.source().implementations){
    const open=row.indexOf("{");
    if(!bind(row.slice(0,open),planHead))continue;
    for(const m of members(row,open)){
      const a=bind(m.row.slice(m.start),`fn @fn(&mut self,@goal:Goal<I,ty::ProjectionClause<I>>,)->QueryResultOrRerunNonErased<I> @@body`);
      if(a&&m.row.slice(0,m.start).slice(-4).join("")==="pub(super)")found.push(typeName(a.fn[0]));
    }
  }
  need(found.length===1,"missing child extension "+child.id);
  return found[0];
}

export function projectionInputs(ctx:RecordIndex,children:string[],methods:string[],variants:Set<string>){
  const s=ctx.scope,root="rustc_type_ir",base="rustc_next_trait_solver::solve",solve=root+"::solve";
  const cx=definition(s,"EvalCtxt","struct",base+"::eval_ctxt");
  const goals=definition(s,"Goal","struct",solve);
  definition(s,"Certainty","enum",solve);
  definition(s,"NestedNormalizationGoals","struct",solve);
  definition(s,"GoalSource","enum",solve);
  definition(s,"QueryResultOrRerunNonErased","type",solve);
  definition(s,"SolverDelegate","trait","rustc_next_trait_solver::delegate");
  const parent=definition(s,"GoalEvaluation","struct",base);
  signature(parent,`pub struct GoalEvaluation<I:Interner>{
    pub goal:Goal<I,I::Predicate>,pub certainty:Certainty,pub has_changed:HasChanged,pub stalled_on:Option<GoalStalledOn>,
  }`);
  signature(parent,"pub enum HasChanged{Yes,No,}");
  signature(goals,"pub struct NestedNormalizationGoals<I:Interner>(pub Vec<(GoalSource,Goal<I,I::Predicate>)>);");
  signature(goals,"pub fn with<Q>(self,cx:I,predicate:impl Upcast<I,Q>)->Goal<I,Q>");
  signature(cx,"pub(super)fn cx(&self)->I");
  signature(cx,"pub(super)fn next_term_infer_of_alias_kind(&mut self,alias_term:ty::AliasTerm<I>,)->I::Term");
  signature(cx,`pub(super)fn evaluate_goal_raw(&mut self,source:GoalSource,goal:Goal<I,I::Predicate>,)
    ->Result<(NestedNormalizationGoals<I>,GoalEvaluation<I>),NoSolutionOrRerunNonErased>`);
  signature(cx,"pub(super)fn add_goal(&mut self,source:GoalSource,mut goal:Goal<I,I::Predicate>,)->Result<(),NoSolutionOrRerunNonErased>");
  signature(cx,"pub(super)fn eq<T:Relate<I>>(&mut self,param_env:I::ParamEnv,lhs:T,rhs:T,)->Result<(),NoSolutionOrRerunNonErased>");
  signature(cx,"pub(in crate::solve)fn evaluate_added_goals_and_make_canonical_response(&mut self,shallow_certainty:Certainty,)->QueryResultOrRerunNonErased<I>");
  signature(cx,"pub(super)inspect:inspect::EvaluationStepBuilder<D>,");
  signature(parent.child("inspect")?.child("build"),"pub(crate)fn make_canonical_response(&mut self,shallow_certainty:Certainty)");
  const pred=definition(s,"ProjectionClause","struct",root+"::predicate");
  definition(s,"ty::SelectAssocCandidate","struct",pred.id);
  definition(s,"ty::ProjectionClause","struct",pred.id);
  definition(s,"Interner","trait",root+"::interner");
  signature(pred,"pub struct ProjectionClause<I:Interner>{pub projection_term:ty::AliasTerm<I>,pub term:I::Term,}");
  signature(pred,"pub struct SelectAssocCandidate<I:Interner,K=ty::AliasTermKind<I>>{pub alias:Alias<I,K>,pub term:I::Term,}");
  const ty=s.find(["ty"])?.owner;
  need(ty?.id===root&&ty.local,"type IR root");
  const owner=definition(s,"ty::AliasTermKind","enum",root+"::term_kind");
  const kind=owner.source().items.get("AliasTermKind")!.row;
  const names=parts(kind.slice(kind.indexOf("{")+1,-1),true).map(row=>typeName(read(row,"@tag{def_id:I::@id}").tag[0]));
  need(names.length===variants.size&&names.every(v=>variants.has(v)),"incomplete projection match");
  const sources=new Map<string,RecordScope>();
  for(const key of children){
    const child=s.child(key);
    need(child&&!child.inlineSource?.(s),"non-inline child module");
    const method=solverMethod(child,cx);
    need(methods.includes(method)&&!sources.has(method),"invalid solver extension "+method);
    sources.set(method,child);
  }
  need(sources.size===methods.length,"missing normalization impl");
  function translated(name:string){
    const scope=sources.get(name)!;
    need(ctx.load(scope)?.includes(name),"missing extension "+name);
    return ctx.relative(scope).replace(/([^/]+)$/,"@$1");
  }
  const [inherent,,free,anon]=methods;
  const ih=translated(inherent),fa=translated(free);
  translated(anon);
  const trace=s.macro(["instrument"]);
  need(trace?.owner.id==="tracing_attributes"&&trace.owner===s.macro(["tracing","instrument"])?.owner,"trace instrument");
  const source=ctx.typeImport(s,["GoalSource"]);
  const certainty=ambiguous(ctx,goals);
  const tags=ctx.provide(ty,"goal",`import { record } from "@rc2ts/compat";
export const AliasTermKind = {
${names.map(n=>'    '+n+': "'+n+'",').join("\n")}
} as const;
export const SelectAssocCandidate: <A,T>(fields:{alias:A;term:T})=>{alias:A;term:T} = record;
`);
  const input=ctx.inputs(s,`import type * as F from "${fa}";
import type * as H from "${ih}";
import type { GoalSource } from "${source}";
export type SolverDelegate<I> = F.SolverDelegate<I>;
export interface Interner<I extends Interner<I>> extends F.Interner<I>,H.Interner<I> {}
export type ProjectionClause<I extends Interner<I>> = F.ty.ProjectionClause<I> & H.ty.ProjectionClause<I>;
type Term<I extends Interner<I>> = ProjectionClause<I>["projection_term"];
type SelectAssocCandidate<I extends Interner<I>> = {alias:Term<I>;term:I["Term"]};
export interface Goal<I extends Interner<I>,P> {
    param_env:I["ParamEnv"];
    predicate:P;
    with(cx:I,clause:SelectAssocCandidate<I>|I["Clause"]):PredicateGoal<I>;
}
export type QueryResultOrRerunNonErased<I extends Interner<I>> =
    F.QueryResultOrRerunNonErased<I> | H.QueryResultOrRerunNonErased<I>;
type PredicateGoal<I extends Interner<I>> = F.Goal<I,I["Predicate"]>;
export type NestedNormalizationGoals<I extends Interner<I>> = {s:GoalSource;g:PredicateGoal<I>}[];
export type GoalEvaluation<I extends Interner<I>> = {
    goal:PredicateGoal<I>; certainty:F.Certainty; has_changed:"Yes"|"No"; stalled_on:object|null;
};
export interface EvalCtxt<D extends SolverDelegate<I>,I extends Interner<I>> {
    readonly delegate:D;
    cx():I;
    next_term_infer_of_alias_kind(alias:Term<I>):I["Term"];
    evaluate_goal_raw(source:GoalSource,goal:PredicateGoal<I>):
        {ok:true;NestedNormalizationGoals:NestedNormalizationGoals<I>;GoalEvaluation:GoalEvaluation<I>} |
        {ok:false;error:F.NoSolutionOrRerunNonErased};
    inspect:{make_canonical_response(certainty:F.Certainty):void};
    eq(env:I["ParamEnv"],lhs:I["Term"],rhs:I["Term"]):F.Fallible<void>;
    add_goal(source:GoalSource,goal:PredicateGoal<I>):F.Fallible<void>;
    evaluate_added_goals_and_make_canonical_response(certainty:F.Certainty):QueryResultOrRerunNonErased<I>;
${methods.map(k=>"    "+k+"(goal:Goal<I,ProjectionClause<I>>):QueryResultOrRerunNonErased<I>;").join("\n")}
}
`);
  return {input,tags,source,certainty};
}

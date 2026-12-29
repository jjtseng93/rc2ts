// Resolve constructor obligations at the supplied type, following the
// blanket Upcast impl to its concrete UpcastFrom and interner operation.
// Each projected body is checked independently of the calling module.
import {basename,dirname,relative,sep} from "node:path";
import {obligationCause} from "./obligation-cause";
import {BodyInputs,ensure} from "./body-inputs";
import {includes} from "./clock-inputs";
import {sameBinding} from "./input-shapes";
import {parts,type Row} from "./item-syntax";
import {derivedVisit} from "./inherent-bindings";
import {recordFields} from "./record-fields";
import type {RecordBinding,RecordIndex,RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {decl,formals,members,ty,type Type} from "./receiver-types";
import {checkSimilarity} from "./similarity";

function signature(scope:RecordScope,text:string){
  ensure(includes(scope.source().tokens,text),"unverified operation "+text.slice(0,45));
}
function definition(scope:RecordScope,path:string){
  const b=scope.find(path.split("::"));
  ensure(b?.owner.local,"unverified input "+path);return b;
}
function invariant(scope:RecordScope,path:string,b:RecordBinding){
  ensure(sameBinding(scope.find(path.split("::")),b),"unmatched "+path);
}
function required(scope:RecordScope,header:string){
  const found=scope.source().implementations.filter(d=>shape(d.row.slice(d.start,d.row.indexOf("{",d.start)),header));
  ensure(found.length===1,"unresolved implementation "+header);
  const d=found[0];return {row:d.row,open:d.row.indexOf("{",d.start)};
}
function input(view:BodyInputs,owner:RecordScope){
  const path=relative(dirname(owner.file),dirname(view.scope.file)).split(sep).join("/");
  return (path.startsWith(".")?path:"./"+path)+"/@"+basename(view.scope.file,".rs");
}
export function dummyBinder(ctx:RecordIndex,tcx:RecordBinding,binder:RecordBinding){
  signature(tcx.owner,"pub fn mk_predicate(self,binder:Binder<'tcx,PredicateKind<'tcx>>)->Predicate<'tcx>{");
  const list=definition(tcx.owner,"ty::List"),interner=definition(binder.owner,"Interner");
  signature(list.owner,"impl<T> Default for &List<T>{fn default()->Self{List::empty()}}");
  const imp=tcx.owner.child("impl_interner");ensure(imp,"interner implementation");
  invariant(imp,"Interner",interner);invariant(imp,"TyCtxt",tcx);
  signature(imp,"type BoundVarKinds=&'tcx List<ty::BoundVariableKind<'tcx>>;");
  const visit=definition(binder.owner,"TypeVisitableExt");
  signature(visit.owner,"fn has_escaping_bound_vars(&self)->bool{self.has_vars_bound_at_or_above(ty::INNERMOST)}");
  const base=binder.owner;
  const bind=required(base,"impl<I:Interner,T> Binder<I,T> where T:TypeVisitable<I>,");
  const dummy=[...members(bind.row,bind.open)].find(d=>d.row[d.start+1]==="dummy");
  ensure(dummy&&shape(dummy.row.slice(dummy.start),`fn dummy(value:T)->Binder<I,T>{
    assert!(!value.has_escaping_bound_vars(),"`+"\x60"+`{value:?}`+"\x60"+` has escaping bound vars, so it cannot be wrapped in a dummy binder.");
    Binder{value,bound_vars:Default::default()}
  }`),"unsupported dummy binder");
  ensure(shape(decl(binder).row.slice(decl(binder).start),"struct Binder<I:Interner,T>{value:T,bound_vars:I::BoundVarKinds,}"),"binder fields");
  const binderRs="use crate::visit::{TypeVisitable,TypeVisitableExt};use crate::Interner;"+
    decl(binder).row.join(" ")+bind.row.slice(0,bind.open+1).join(" ")+dummy.row.join(" ")+"}";
  // Only the selected payload is visited. The enclosing variants each
  // contain exactly that one field and neither has extra visit hooks.
  const binderTs=`import { TypeVisitable, Interner, assert, Default } from "@rc2ts/collections";

export interface Binder<I extends Interner, T> {
    value: T,
    bound_vars: I["BoundVarKinds"],
}

export class Binder<I extends Interner, T> {
    static dummy<I extends Interner, T extends TypeVisitable<I>, U>(value: U, visitor: T): Binder<I, U> {
        assert(!visitor.has_escaping_bound_vars(), "`+"\x60"+`{value:?}`+"\x60"+` has escaping bound vars, so it cannot be wrapped in a dummy binder.", value, undefined);
        return { value, bound_vars: Default.default() };
    }
}
`;
  checkSimilarity(base.id,binderRs,binderTs);
  return ctx.provide(base,"Binder",binderTs);
}

export function castConstructor(view:BodyInputs,b:RecordBinding,key:string,values:Type[]){
  const {ctx}=view,s=b.owner;
  ensure(b.kind==="struct"&&values.length===5,"unsupported static constructor");
  const [cx,cause,depth,param,clause]=values,tcx=cx.binding,c=cause.binding,p=param.binding,from=clause.binding;
  ensure(tcx&&c&&p&&from&&depth.name==="usize"&&!depth.binding&&cx.args.length===1&&
    cx.args[0].name==="$tcx"&&[cx,cause,depth,param,clause].every(t=>!t.borrow)&&
    [cause,param,clause].every(t=>t.args.length===1&&t.args[0].name==="$tcx"),"expected common context lifetime");
  invariant(s,"TyCtxt",tcx);invariant(s,"ObligationCause",c);invariant(s,"ty::ParamEnv",p);
  invariant(s,"ty::ProjectionClause",from);
  const predicate=definition(s,"ty::Predicate"),middle=predicate.owner;
  ensure(from.owner===middle,"projection predicate alias");
  const ir=definition(middle,"ir::ProjectionClause"),binder=definition(middle,"ir::Binder");
  const upper=definition(s,"Upcast"),lower=definition(middle,"UpcastFrom");
  ensure(upper.owner===lower.owner&&upper.kind==="trait"&&lower.kind==="trait","upcast declarations");
  signature(upper.owner,"impl<I,T,U> Upcast<I,U> for T where U:UpcastFrom<I,T>,{fn upcast(self,interner:I)->U{U::upcast_from(self,interner)}}");
  const exported=ctx.recordExport?.(upper.owner,upper.name,"export function "+upper.name+"<I, T, U>(");
  ensure(exported,"unavailable blanket Upcast");
  const upcast=ctx.link(upper.owner);
  const clauseKind=definition(middle,"ir::ClauseKind"),predicateKind=definition(middle,"ir::PredicateKind");
  ensure(predicateKind.owner===clauseKind.owner&&derivedVisit(ir),"invalid predicate kinds");
  for(const [kind,variant,field] of [[clauseKind,"Projection","ty::ProjectionClause<I>"],[predicateKind,"Clause","ClauseKind<I>"]] as const){
    const {row}=decl(kind),entries=parts(row.slice(formals(kind).end+1,-1));
    ensure(derivedVisit(kind,true)&&entries.some(entry=>shape(entry,variant+"("+field+")")),"invalid visitor variant "+variant);
  }
  signature(ir.owner,"pub struct ProjectionClause<I:Interner>{pub projection_term:ty::AliasTerm<I>,pub term:I::Term,}");
  const binderSpec=dummyBinder(ctx,tcx,binder);
  const bound=required(middle,"impl<'tcx> UpcastFrom<TyCtxt<'tcx>,ty::Binder<'tcx,PredicateKind<'tcx>>> for Predicate<'tcx>");
  const project=required(middle,"impl<'tcx> UpcastFrom<TyCtxt<'tcx>,ProjectionClause<'tcx>> for Predicate<'tcx>");
  ensure(shape(bound.row.slice(bound.open),"{fn upcast_from(from:ty::Binder<'tcx,PredicateKind<'tcx>>,tcx:TyCtxt<'tcx>)->Self{tcx.mk_predicate(from)}}")&&
    shape(project.row.slice(project.open),"{fn upcast_from(from:ProjectionClause<'tcx>,tcx:TyCtxt<'tcx>)->Self{ty::Binder::dummy(PredicateKind::Clause(ClauseKind::Projection(from))).upcast(tcx)}}"),
    "unsupported interner upcast");
  const aliases=["ProjectionClause","ClauseKind","PredicateKind"].map(name=>{
    const a=definition(middle,name),d=decl(a);
    ensure(shape(d.row.slice(d.start),"type "+name+"<'tcx>=ir::"+name+"<TyCtxt<'tcx>>;"),"unsupported alias "+name);
    return d.row.join(" ");
  });
  const predicateRs="use rustc_type_ir as ir;use crate::ty::{self,TyCtxt,Upcast,UpcastFrom};"+
    [...aliases,bound.row.join(" "),project.row.join(" ")].join("\n");
  const inputs=ctx.inputs(middle,`import type { TyCtxt, Predicate, ty } from "${input(view,middle)}";
export type { TyCtxt, Predicate };
export namespace ir {
    type ProjectionClause<I> = I extends TyCtxt<infer L> ? ty.ProjectionClause<L> : never;
    type ClauseKind<I> = { Projection: ProjectionClause<I> };
    type PredicateKind<I> = { Clause: ClauseKind<I> };
}
`);
  const predicateTs=`import type { ir, TyCtxt, Predicate } from "${inputs}";
import type { UpcastFrom } from "${upcast}";
import * as ty from "${binderSpec}";

export type ProjectionClause<$tcx> = ir.ProjectionClause<TyCtxt<$tcx>>;
export type ClauseKind<$tcx> = ir.ClauseKind<TyCtxt<$tcx>>;
export type PredicateKind<$tcx> = ir.PredicateKind<TyCtxt<$tcx>>;

class Bound<$tcx> implements UpcastFrom<TyCtxt<$tcx>, ty.Binder<TyCtxt<$tcx>, PredicateKind<$tcx>>, Predicate<$tcx>> {
    upcast_from(from: ty.Binder<TyCtxt<$tcx>, PredicateKind<$tcx>>, tcx: TyCtxt<$tcx>) {
        return tcx.mk_predicate(from);
    }
}

export class FromProjection<$tcx> implements UpcastFrom<TyCtxt<$tcx>, ProjectionClause<$tcx>, Predicate<$tcx>> {
    upcast_from(from: ProjectionClause<$tcx>, tcx: TyCtxt<$tcx>) {
        return new Bound<$tcx>().upcast_from(ty.Binder.dummy({ Clause: { Projection: from } }, from), tcx);
    }
}
`;
  checkSimilarity(middle.id,predicateRs,predicateTs);
  const cast=ctx.provide(middle,"Upcast",predicateTs),{ctor,inputs:common}=obligationConstructor(ctx,b,key,upcast);
  view.shared(c,["$tcx"],common,c.name);
  view.shared(p,["$tcx"],common,"ty."+p.name);
  const result=ty(predicate.name,cx.args,predicate);
  view.contract(b,["$tcx","T"],"cause: ObligationCause<$tcx>;\nparam_env: ParamEnv<$tcx>;\npredicate: T;\nrecursion_depth: usize;");
  view.member(tcx,"BoundVarKinds","readonly BoundVarKinds: readonly [];");
  view.member(tcx,"mk_predicate",'mk_predicate(from: import("'+binderSpec+'").Binder<TyCtxt<$tcx>, import("'+cast+'").PredicateKind<$tcx>>): '+view.internal(result)+";");
  return {ctor,cast,result:ty(b.name,[cx.args[0],result],b)};
}

// Both callers supply checked Rust types for the compiler context,
// cause and environment. Keep the exact input types in the returned
// record without depending on a particular consumer's private view.
export function obligationConstructor(ctx:RecordIndex,b:RecordBinding,key:string,upcast:string){
  const s=b.owner;
  const d=decl(b),outer=required(s,"impl<'tcx,O> "+b.name+"<'tcx,O>");
  const fn=[...members(outer.row,outer.open)].find(m=>m.row[m.start+1]===key);
  ensure(shape(d.row.slice(d.start).slice(0,9),"struct "+b.name+"<'tcx,T>{"),"struct header");
  const fields=recordFields(d.row.slice(formals(b).end+1,-1),a=>["type_foldable","type_visitable"].includes(a[0]));
  ensure([...fields.values()].map(f=>f.name+":"+f.type.join("")).join(",")==="cause:ObligationCause<'tcx>,param_env:ty::ParamEnv<'tcx>,predicate:T,recursion_depth:usize","constructor fields");
  ensure(fn?.vis==="pub"&&shape(fn.row.slice(fn.start),`fn ${key}(
    tcx:TyCtxt<'tcx>,cause:ObligationCause<'tcx>,recursion_depth:usize,param_env:ty::ParamEnv<'tcx>,
    predicate:impl Upcast<TyCtxt<'tcx>,O>,)->${b.name}<'tcx,O>{
    let predicate=predicate.upcast(tcx);${b.name}{cause,param_env,recursion_depth,predicate}}`),"constructor operation");
  const make=[...members(outer.row,outer.open)].find(m=>m.row[m.start+1]==="new");
  ensure(make?.vis==="pub"&&shape(make.row.slice(make.start),`fn new(
    tcx:TyCtxt<'tcx>,cause:ObligationCause<'tcx>,param_env:ty::ParamEnv<'tcx>,
    predicate:impl Upcast<TyCtxt<'tcx>,O>,)->${b.name}<'tcx,O>{
    Self::${key}(tcx,cause,0,param_env,predicate)}`),"default recursion depth");
  const ctorRs="pub use rustc_middle::traits::*;use rustc_middle::ty::{self,TyCtxt,Upcast};"+
    d.row.join(" ")+outer.row.slice(0,outer.open+1).join(" ")+make.row.join(" ")+fn.row.join(" ")+"}";
  const cause=definition(s,"ObligationCause"),env=definition(s,"ty::ParamEnv");
  ensure(cause.kind==="struct"&&env.kind==="struct","obligation input types");
  signature(env.owner,`pub fn caller_bounds(self,)->CallerBoundsAccessor<TyCtxt<'tcx>,
    impl Iterator<Item=ty::Clause<'tcx>>,NoClauses>`);
  obligationCause(ctx,cause.owner);
  const base=relative(dirname(s.file),dirname(cause.owner.file)).split(sep).join("/");
  const spec=(base.startsWith(".")?base:"./"+base)+"/"+basename(cause.owner.file,".rs")+".cause";
  const local=ctx.inputs(s,`export type { usize } from "@rc2ts/compat";
export type { ObligationCause } from "${spec}";
export namespace ty {
    export interface ParamEnv<tcx, Bounds extends object = object> { caller_bounds(): Bounds }
}
`);
  const dir=relative(dirname(ctx.scope.file),dirname(s.file)).split(sep).join("/");
  const inputs=(dir.startsWith(".")?dir:"./"+dir)+local.slice(1);
  const ctorTs=`import type { ObligationCause, ty, usize } from "${local}";
import { Upcast, UpcastFrom } from "${upcast}";
export interface ${b.name}<$tcx, T> {
    cause: ObligationCause<$tcx>,
    param_env: ty.ParamEnv<$tcx>,
    predicate: T,
    recursion_depth: usize,
}

export class ${b.name}<$tcx, T> {
    static new<$tcx, O, P, TyCtxt>(
        tcx: TyCtxt,
        cause: ObligationCause<$tcx>,
        param_env: ty.ParamEnv<$tcx>,
        predicate: P,
        cast: UpcastFrom<TyCtxt, P, O>,
    ): ${b.name}<$tcx, O> {
        return this.${key}(tcx, cause, 0, param_env, predicate, cast);
    }

    static ${key}<$tcx, O, P, TyCtxt>(
        tcx: TyCtxt,
        cause: ObligationCause<$tcx>,
        recursion_depth: usize,
        param_env: ty.ParamEnv<$tcx>,
        predicate: P,
        cast: UpcastFrom<TyCtxt, P, O>,
    ): ${b.name}<$tcx, O> {
        let $predicate = Upcast(cast).upcast(predicate, tcx);
        return { cause, param_env, recursion_depth, predicate: $predicate };
    }
}
`;
  checkSimilarity(s.id,ctorRs,ctorTs);
  return {ctor:ctx.provide(s,b.name,ctorTs),inputs};
}

// Structural contracts for borrowed pattern inputs. The enum and methods
// we actually execute are projected from the resolved provider below.
import type {RecordIndex,RecordScope} from "./record-index";
import {shape,requireShape} from "./record-repetitions";
import {find,same} from "./query-contract";
import {members} from "./receiver-types";
import {ensure} from "./body-inputs";
import {signature,variantTags} from "./lint-handler";
import {checkSimilarity} from "./similarity";
import {alternatives,translateRules} from "./pattern-methods";

function patternBindings(s:RecordScope){
  const env=find(s,"PatCx"),arm=find(s,"MatchArm");
  ensure(arm.owner.id===env.owner.id&&arm.kind==="struct"&&env.kind==="trait","pattern context");
  const ctor=find(env.owner,"constructor::Constructor"),pat=find(env.owner,"pat::DeconstructedPat");
  const wild=find(pat.owner,"PatOrWild"),split=find(ctor.owner,"SplitConstructorSet");
  ensure(ctor.kind==="enum"&&pat.kind==="struct"&&wild.kind==="enum"&&split.kind==="struct","pattern declarations");
  for(const provider of [pat.owner,ctor.owner])same(provider,"PatCx",env);
  same(pat.owner,"Constructor",ctor);
  same(env.owner,"DeconstructedPat",pat);
  signature(env.owner,`pub struct MatchArm<'p,Cx:PatCx>{
    pub pat:&'p DeconstructedPat<Cx>,pub has_guard:bool,pub arm_data:Cx::ArmData,}`);
  signature(env.owner,"fn ctors_for_ty(&self,ty:&Self::Ty)->Result<ConstructorSet<Self>,Self::Error>;");
  signature(env.owner,`fn report_mixed_deref_pat_ctors(&self,deref_pat:&DeconstructedPat<Self>,
    normal_pat:&DeconstructedPat<Self>,)->Self::Error;`);
  signature(ctor.owner,`pub struct SplitConstructorSet<Cx:PatCx>{
    pub present:SmallVec<[Constructor<Cx>;1]>,pub missing:Vec<Constructor<Cx>>,pub missing_empty:Vec<Constructor<Cx>>,}`);
  signature(ctor.owner,`pub fn split<'a>(&self,ctors:impl Iterator<Item=&'a Constructor<Cx>>+Clone,)
    ->SplitConstructorSet<Cx> where Cx:'a,`);
  signature(ctor.owner,"pub(crate) fn arity(&self,cx:&Cx,ty:&Cx::Ty)->usize");
  signature(ctor.owner,"pub(crate) fn is_covered_by(&self,cx:&Cx,other:&Self)->Result<bool,Cx::Error>");
  for(const v of ["Wildcard,","DerefPattern(Cx::Ty),","Opaque(OpaqueId),"])signature(ctor.owner,v);
  signature(pat.owner,"pub struct IndexedPat<Cx:PatCx>{pub idx:usize,pub pat:DeconstructedPat<Cx>,}");
  signature(pat.owner,"pub(crate) fn is_or_pat(&self)->bool");
  signature(pat.owner,"pub fn ctor(&self)->&Constructor<Cx>");
  signature(pat.owner,"pub fn ty(&self)->&Cx::Ty");
  signature(pat.owner,"pub fn iter_fields<'a>(&'a self)->impl Iterator<Item=&'a IndexedPat<Cx>>");
  signature(pat.owner,`pub(crate) fn specialize<'a>(&'a self,other_ctor:&Constructor<Cx>,
    other_ctor_arity:usize,)->SmallVec<[PatOrWild<'a,Cx>;2]>`);
  return {env,arm,ctor,pat,wild,split};
}

function project(owner:RecordScope){
  const vector=owner.find(["SmallVec"]),macro=owner.macro(["smallvec"]);
  ensure(vector?.owner.id==="smallvec"&&vector.name==="SmallVec"&&vector.kind==="struct"&&
    macro?.owner.id===vector.owner.id&&macro.name==="smallvec"&&
    macro.rules.some(r=>shape(r.pattern,"$($x:expr),+ $(,)?")&&r.expansion.join("").includes("vec.push($x)")),"small vector input");
  const row=owner.source().items.get("PatOrWild")!.row;
  requireShape(row,"pub(crate) enum PatOrWild<'p,Cx:PatCx>{Wild,Pat(&'p DeconstructedPat<Cx>),}",{});
  const impls=owner.source().implementations.filter(d=>shape(d.row.slice(0,d.row.indexOf("{")),"impl<'p,Cx:PatCx> PatOrWild<'p,Cx>"));
  ensure(impls.length===1,"pattern alternative implementation");
  const impl=impls[0].row,i=impl.indexOf("{");
  const methods=[...members(impl,i)].filter(d=>alternatives.some(([source])=>shape(d.row,source)));
  const body=translateRules(methods.map(d=>({body:d.row,docs:[],comments:[]})),alternatives);
  const code=`export class PatOrWild<Cx extends PatCx<Cx>> {
    static Wild<Cx extends PatCx<Cx>>() { return new PatOrWild<Cx>(None); }
    static Pat<Cx extends PatCx<Cx>>(pat: DeconstructedPat<Cx>) { return new PatOrWild(pat); }
    private constructor(readonly pat: Pat<Cx>) {}

${body}
}`;
  const rust=[...row,...impl.slice(0,i+1),...methods.flatMap(d=>d.row),"}"].join(" ");
  checkSimilarity(owner.id+"::PatOrWild",rust,code);
  return code;
}

export function columnInputs(ctx:RecordIndex){
  const s=ctx.scope,{ctor,pat,wild,split}=patternBindings(s);
  for(const b of [ctor,pat,wild,split])same(s,b.name,b);
  const tag=variantTags(ctor.owner,ctor.name,"Tag");
  const code=project(wild.owner);
  ctx.provide(wild.owner,"wild",`import { type Result, Err, type Option, None, Some, type bool, type usize } from "@rc2ts/compat";
import { BorrowVec, PatternList as Vec, indexRange as range, singleVec as smallvec, FieldList } from "@rc2ts/collections/columns";

export { Vec, BorrowVec, columnRange as range, FieldList, type Result, Err, type Option, None, Some };
export function OkUnit<T>(value:T):Result<T, never>{return {ok:true,value};}
class SuccessSet<T>{readonly ok=true; constructor(readonly value:T){}}
export function Ok<T>(value:T):Result<T,never>{return new SuccessSet(value);}
${tag}
export const Wildcard = Tag.Wildcard, Opaque = Tag.Opaque, DerefPattern = Tag.DerefPattern;
export type Pat<Cx extends PatCx<Cx>> = Option<DeconstructedPat<Cx>>;
type Self<Cx extends PatCx<Cx>> = PatOrWild<Cx>;
type SmallVec<A extends [unknown,number]> = BorrowVec<A[0]>;

export interface PatCx<Cx extends PatCx<Cx>> {
    readonly Ty: {};
    readonly Error: unknown;
    readonly ArmData: unknown;
    ctors_for_ty(ty: Cx["Ty"]): Result<ConstructorSet<Cx>, Cx["Error"]>;
    report_mixed_deref_pat_ctors(deref_pat: DeconstructedPat<Cx>, normal_pat: DeconstructedPat<Cx>): Cx["Error"];
}
export interface MatchArm<Cx extends PatCx<Cx>> {
    readonly pat: DeconstructedPat<Cx>;
    readonly has_guard: bool;
    readonly arm_data: Cx["ArmData"];
}
export interface Constructor<Cx extends PatCx<Cx>> {
    readonly tag: Tag;
    arity(cx: Cx, ty: Cx["Ty"]): usize;
    is_covered_by(cx: Cx, other: Constructor<Cx>): Result<bool, Cx["Error"]>;
}
export interface SplitConstructorSet<Cx extends PatCx<Cx>> {
    present: readonly Constructor<Cx>[];
    missing: readonly Constructor<Cx>[];
    missing_empty: readonly Constructor<Cx>[];
}
export interface ConstructorSet<Cx extends PatCx<Cx>> {
    split(ctors: Iterable<Constructor<Cx>> & { clone(): Iterable<Constructor<Cx>> }): SplitConstructorSet<Cx>;
}
export interface DeconstructedPat<Cx extends PatCx<Cx>> {
    is_or_pat(): bool;
    ctor(): Constructor<Cx>;
    ty(): Cx["Ty"];
    iter_fields(): FieldList<{readonly idx: usize; readonly pat: DeconstructedPat<Cx>}>;
    specialize(other_ctor: Constructor<Cx>, other_ctor_arity: usize): BorrowVec<PatOrWild<Cx>>;
}
export function unwrap_or<T,E>(value: Result<T,E>, other: T): T { return value.ok ? value.value : other; }
enum PatOrWildId { Wild, Pat }
function match<Cx extends PatCx<Cx>,R>(value: PatOrWild<Cx>, wild: PatOrWildId.Wild, none: () => R,
    ctor: PatOrWildId.Pat, some: (pat: DeconstructedPat<Cx>) => R): R {
    if (wild !== PatOrWildId.Wild || ctor !== PatOrWildId.Pat) throw Error("unknown pattern");
    return value.pat === None ? none() : some(value.pat);
}
function match_pat<Cx extends PatCx<Cx>,R>(value: PatOrWild<Cx>, ctor: PatOrWildId.Pat,
    guard: (pat: DeconstructedPat<Cx>) => bool, body: (pat: DeconstructedPat<Cx>) => R, other: () => R): R {
    if (ctor !== PatOrWildId.Pat) throw Error("unknown pattern");
    return value.pat !== None && guard(value.pat) ? body(value.pat) : other();
}

// Array columns have a separate destination from the inline SmallVec.
function columnRange(start:usize,end:usize){
    return {map<T>(f:(i:usize)=>T){
        return {collect(){return Array.from({length:end-start},(_,i)=>f(i+start));}};
    }};
}

// Separating Option callbacks from the bool and SmallVec results keeps
// the payload shape available to AOT at downstream zip and filter_map calls.
function match_opt<Cx extends PatCx<Cx>>(value: PatOrWild<Cx>, wild: PatOrWildId.Wild, none: () => null,
    ctor: PatOrWildId.Pat, some: (pat: DeconstructedPat<Cx>) => Pat<Cx>): Pat<Cx> {
    if (wild !== PatOrWildId.Wild || ctor !== PatOrWildId.Pat) throw Error("unknown pattern");
    return value.pat === None ? none() : some(value.pat);
}

${code}
`);
  return ctx.relative(wild.owner,"wild");
}

export function validationInputs(ctx:RecordIndex){
  const s=ctx.scope,{env,arm,ctor,wild}=patternBindings(s);
  const column=find(s,"PatternColumn");
  ensure(column.kind==="struct"&&column.name==="PatternColumn","pattern column");
  for(const b of [env,arm,wild,ctor])same(column.owner,b.name,b);
  for(const name of ["Wildcard","Opaque","DerefPattern"]){
    const v=s.variant([name]);
    ensure(v?.owner.id===ctor.owner.id&&v.name===ctor.name&&v.variant===name,"unbound constructor "+name);
  }
  ensure(ctx.load(column.owner)?.includes("export class PatternColumn<"),"missing column implementation");
  return {column:ctx.relative(column.owner),types:ctx.relative(wild.owner,"wild")};
}

import {signature} from "./lint-handler";
import {choices} from "./filtered-records";
import {verifyEvent} from "./linked-schema";
import {find,same} from "./query-contract";
import type {RecordIndex} from "./record-index";
import type {Captures} from "./choice-head";
import {need} from "./traversal-model";
import type {Directives} from "./use";

export function builderBindings(ctx:RecordIndex,d:Directives,names:Set<string>){
  const s=ctx.scope;
  const globs=new Set(["rustc_middle::mir","rustc_middle::thir"]),macros=new Set(["tracing::debug","tracing::instrument"]);
  for(const u of d.uses){
    const path=u.path.join("::");
    need(!u.vis&&!u.extern,"builder import");
    if(u.glob)need(globs.delete(path),"IR glob");
    else if(!macros.delete(path)){
      need(names.delete(u.local)&&u.local===u.path.at(-1),"builder type");
      same(s,path,find(s,u.local));
    }else need(u.local===u.path.at(-1),"tracing import");
  }
  need(!names.size&&!globs.size&&!macros.size&&!d.modules.length&&
    ["Box","Some","None","assert","matches"].every(k=>s.prelude(k)),"missing builder bindings");
  const attr=s.macro(["instrument"]);
  need(attr?.owner.id==="tracing_attributes"&&attr.owner===s.macro(["tracing","instrument"])?.owner,"instrument attribute");
  return s;
}

// Keep hooks on the input Builder. The category, coverage and mutability
// providers are real translated modules. Numeric block and local-place
// constructors use the same host representation as the scalar MIR builder.
export function operandInputs(ctx:RecordIndex,d:Directives,a:Captures){
  const names=new Set(["TempLifetime","Builder","BlockAnd","BlockAndExtension","NeedsTemporary","LintLevel","Category"]);
  const s=builderBindings(ctx,d,names);
  verifyEvent(s,"debug",["?",a.category[0],",","?",a.expr[0],".","kind"]);
  verifyEvent(s,"debug",[a.fmt[0],",",a.block[0],",",a.expr[0]]);
  const b=find(s,"Builder").owner,scope=find(s,"LintLevel").owner;
  same(b,"NeedsTemporary",find(s,"NeedsTemporary"));
  same(b,"BlockAnd",find(s,"BlockAnd"));
  same(b,"BlockAndExtension",find(s,"BlockAndExtension"));
  signature(b,"enum NeedsTemporary{No,Maybe,}");
  signature(b,"struct BlockAnd<T>(BasicBlock,T);");
  signature(b,"impl BlockAndExtension for BasicBlock{fn and<T>(self,v:T)->BlockAnd<T>{BlockAnd(self,v)}");
  signature(b,"fn typing_env(&self)->ty::TypingEnv<'tcx>{");
  signature(scope,"pub(crate) enum LintLevel{Inherited,Explicit(HirId),}");
  signature(scope,"pub(crate) fn local_scope(&self)->region::Scope{");
  signature(scope,`pub(crate) fn in_scope<F,R>(&mut self,(region_scope,source_info):(region::Scope,SourceInfo),
    lint_level:LintLevel,f:F,)->BlockAnd<R> where F:FnOnce(&mut Builder<'a,'tcx>)->BlockAnd<R>,{`);
  const rule=s.macro(["unpack"]);
  need(rule?.owner===b,"unpack macro");
  signature(b,"macro_rules! unpack{($x:ident = $c:expr)=>{{let BlockAnd(b,v)=$c;$x=b;v}};}");
  const region=find(s,"TempLifetime").owner;
  signature(region,"pub struct Scope{pub local_id:hir::ItemLocalId,pub data:ScopeData,}");
  signature(region,"pub enum ScopeData{Node,CallSite,Arguments,Destruction,IfThen,IfThenRescope,MatchGuard,Remainder(FirstStatementIndex),}");
  signature(region,"pub struct TempLifetime{pub temp_lifetime:Option<Scope>,pub backwards_incompatible:Option<Scope>,}");
  const expr=b.child("expr"),marker=b.child("coverageinfo"),category=find(s,"Category").owner,mut=find(s,"Mutability").owner;
  signature(expr?.child("as_temp"),`pub(crate) fn as_temp(&mut self,mut block:BasicBlock,temp_lifetime:TempLifetime,
    expr_id:ExprId,mutability:Mutability,)->BlockAnd<Local>{`);
  signature(expr?.child("as_constant"),"pub(crate) fn as_constant(&mut self,expr:&Expr<'tcx>)->ConstOperand<'tcx>{");
  need(marker&&ctx.load(marker)?.includes("push_coverage_point_for_expr(")&&ctx.load(category)?.includes("of(ek: ExprKind<")&&
    ctx.load(mut)?.includes("export enum Mutability"),"missing operand providers");
  const ty=find(b,"TyCtxt").owner,util=ty.parent?.()?.child("util");
  signature(ty,"pub fn features(self)->&'tcx rustc_feature::Features{");
  signature(ty,"place_elems:pub mk_place_elems(PlaceElem<'tcx>),");
  for(const k of ["is_sized","needs_drop"])
    signature(util,"pub fn "+k+"(self,tcx:TyCtxt<'tcx>,typing_env:ty::TypingEnv<'tcx>)->bool{");
  signature(util,"pub fn type_is_copy_modulo_regions(self,typing_env:ty::TypingEnv<'tcx>,ty:Ty<'tcx>,)->bool{");
  const local=find(s,"LocalInfo"),mir=local.owner,variants=choices(local);
  const tags=[...variants.keys()].map(v=>JSON.stringify(v)).join("|");
  need(variants.has("Boring")&&variants.has("BlockTailTemp"),"local information");
  signature(mir,"pub local_info:ClearCrossCrate<Box<LocalInfo<'tcx>>>,");
  signature(mir,"pub fn as_mut(&mut self)->ClearCrossCrate<&mut T>{");
  signature(mir,"pub fn unwrap_crate_local(self)->T{");
  signature(mir.child("statement"),"impl From<Local> for Place<'_>{#[inline] fn from(local:Local)->Self{Place{local,projection:List::empty()}}}");
  signature(find(s,"Operand").owner,"Move(Place<'tcx>),");
  signature(find(s,"Operand").owner,"Constant(Box<ConstOperand<'tcx>>),");
  const thir=find(s,"ExprKind").owner,kinds=choices(find(s,"ExprKind"));
  same(thir,"ExprId",find(s,"ExprId"));
  same(category,"ExprKind",find(s,"ExprKind"));
  need(kinds.has("Scope")&&kinds.get("Deref")?.fields?.get("arg")?.type.join()==="ExprId","operand payloads");
  const exprId=find(s,"ExprId");
  need(exprId.indexType&&exprId.indexMax,"expression index");
  ctx.provide(s,"api",`import { Builder } from "${ctx.relative(marker)}";
import type { Session, SourceInfo, HirId } from "${ctx.relative(marker,"api")}";
import type { BlockAnd } from "@rc2ts/mir";
import { LocalPlace } from "@rc2ts/mir";
export const Place = LocalPlace;
export { Mutability } from "${ctx.relative(mut)}";
import type { Mutability } from "${ctx.relative(mut)}";
export { assert, Some, None, Box, unwrapOption } from "@rc2ts/compat";
export { ExprKind } from "${ctx.relative(thir,"variants.ExprKind")}";
import type { ExprKind } from "${ctx.relative(thir,"variants.ExprKind")}";
export type { ExprId } from "${ctx.relative(thir,"types")}";
import type { ExprId } from "${ctx.relative(thir,"types")}";
import type { ConstOperand } from "@rc2ts/mir";
import { newtype_index } from "@rc2ts/collections";
export const ExprIndex = newtype_index<ExprId>(${exprId.indexMax});
export type BasicBlock = number;
export type Local = number;
export type Scope = { readonly local_id: HirId["local_id"]; readonly data:
    {tag:"Node"|"CallSite"|"Arguments"|"Destruction"|"IfThen"|"IfThenRescope"|"MatchGuard"} | {tag:"Remainder";data:number} };
export interface TempLifetime { temp_lifetime: Scope|null; backwards_incompatible: Scope|null }
export enum NeedsTemporary { No, Maybe }
export type LintLevel = { tag: "Explicit"; data: HirId };
export const LintLevel = { Explicit(data:HirId): LintLevel { return {tag:"Explicit",data}; } };
export type LocalInfo<T> = {tag:${tags}};
export const LocalInfo = { Boring:{tag:"Boring"}, BlockTailTemp:"BlockTailTemp" } as const;
export const PlaceElem = { Deref:{tag:"Deref"} } as const;
type Element = typeof PlaceElem.Deref;
export interface Place<T> { local: Local; projection: readonly (Element|{tag:"Field",index:number,ty:string})[] }
export class Move<T>{
    readonly tag="Move";
    constructor(readonly Move:Place<T>){}
}
export type Operand<T> = {tag:"Constant",Constant:ConstOperand<T>} | Move<T>;
export const Operand = {
    Constant<T>(data: ConstOperand<T>): Operand<T> { return {tag:"Constant",Constant:data}; },
    Move<T>(data: Place<T>): Operand<T> { return new Move(data); },
};
export interface Ty<T> {
    needs_drop(tcx: TyCtxt<T>, env: object): boolean;
    is_sized(tcx: TyCtxt<T>, env: object): boolean;
}
export interface TyCtxt<T> {
    readonly sess: Session;
    features(): { unsized_fn_params(): boolean };
    type_is_copy_modulo_regions(env: object, ty: Ty<T>): boolean;
    mk_place_elems(elems: readonly Element[]): readonly Element[];
}
export interface Expr<T> {
    readonly span: SourceInfo["span"];
    readonly temp_scope_id: HirId["local_id"];
    readonly ty: Ty<T>;
    readonly kind: Exclude<ExprKind<"_">, {tag:"Scope"}> | {tag:"Scope", region_scope:Scope, hir_id:HirId, value:ExprId};
}
export interface LocalDecl<T> {
    local_info: { as_mut(): { unwrap_crate_local(): {value: LocalInfo<T>} } };
}
export abstract class BuilderState<T> extends Builder<T> {
    abstract readonly tcx: TyCtxt<T>;
    abstract readonly thir: {at(id:number): Expr<T>};
    abstract readonly local_decls: {at(id:Local): LocalDecl<T>};
    abstract local_scope(): Scope;
    abstract typing_env(): object;
    abstract as_constant(expr: Expr<T>): ConstOperand<T>;
    abstract as_temp(block:BasicBlock, scope:TempLifetime, expr_id:ExprId, mutability:Mutability): BlockAnd<Local>;
    abstract in_scope(region:[Scope,SourceInfo], lint:LintLevel, fn:(self:this)=>BlockAnd<Operand<T>>): BlockAnd<Operand<T>>;
}
`);
  return {api:ctx.relative(s,"api"),category:ctx.relative(category)};
}

import {basename} from "node:path";
import {choices,scopedEquality} from "./filtered-records";
import {signature} from "./lint-handler";
import {select} from "./projection";
import {find,inputMethod,same} from "./query-contract";
import type {RecordIndex,RecordScope} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import type {Directives} from "./use";

// This slice is needed because the scalar MIR StatementKind does not include
// instrumentation. Only the default, empty debug list is constructed here.
export function markerStatement(ctx:RecordIndex,owner:RecordScope,markers:RecordScope){
  const source=select(owner.source().tokens,"use super::*;",
    "pub struct Statement<'tcx>{pub source_info:SourceInfo,pub kind:StatementKind<'tcx>,pub debuginfos:StmtDebugInfos<'tcx>,}",
    "impl<'tcx> Statement<'tcx>{",
    "pub fn new(source_info:SourceInfo,kind:StatementKind<'tcx>)->Self{Statement{source_info,kind,debuginfos:StmtDebugInfos::default()}}}");
  const syntax=find(owner,"StatementKind").owner;
  signature(syntax,"Assign(Box<(Place<'tcx>,Rvalue<'tcx>)>),");
  signature(syntax,"FakeRead(Box<(FakeReadCause,Place<'tcx>)>),");
  signature(syntax,"PlaceMention(Box<Place<'tcx>>),");
  signature(syntax,"pub enum FakeReadCause{ForMatchGuard,ForMatchedPlace(Option<LocalDefId>),ForGuardBinding,ForLet(Option<LocalDefId>),ForIndex,}");
  const fields=owner.source().items.get("StmtDebugInfos");
  need(fields?.attrs.some(a=>a[0]==="derive"&&a.includes("Default")),"debug-info default");
  signature(owner,"pub struct StmtDebugInfos<'tcx>(Option<ThinVec<StmtDebugInfo<'tcx>>>);");
  const ts=`import { SourceInfo, StatementKind, StmtDebugInfos } from "./statement.cov";
export interface Statement<tcx> {
    source_info: SourceInfo,
    kind: StatementKind<tcx>,
    debuginfos: StmtDebugInfos<tcx>,
}
export const Statement = {
    new<tcx>(source_info: SourceInfo, kind: StatementKind<tcx>): Statement<tcx> {
        return { source_info, kind, debuginfos: StmtDebugInfos.default() };
    }
}`;
  checkSimilarity(owner.file+" Statement::new",source.join(" "),ts);
  ctx.provide(owner,"marker",ts+"\n");
  ctx.provide(owner,"cov",`import type { HirId } from "@rc2ts/collections";
import type { PointKind } from "./${basename(ctx.relative(markers))}";
export type { SourceInfo } from "@rc2ts/mir";
export type StmtDebugInfos<T> = null;
export const StmtDebugInfos = { default(): null { return null; } };
export type CoverageKind = {tag: "Point", Point: {point_kind: PointKind, hir_id: HirId}};
import type { Place, Rvalue } from "@rc2ts/mir";
type LocalDefId = HirId["owner"]["def_id"];
export type FakeReadCause = {tag:"ForMatchGuard"|"ForGuardBinding"|"ForIndex"} |
    {tag:"ForMatchedPlace"|"ForLet",data:LocalDefId|null};
export type StatementKind<T> = {tag: "Coverage", Coverage: CoverageKind} | {tag:"StorageLive",StorageLive:number} |
    {tag:"Assign",Assign:[Place<T>,Rvalue<T>]} | {tag:"FakeRead",FakeRead:[FakeReadCause,Place<T>]} |
    {tag:"PlaceMention",PlaceMention:Place<T>};
`);
}

function branchInputs(ctx:RecordIndex,b:RecordScope){
  const tcx=find(b,"TyCtxt").owner;
  signature(tcx,"pub sess:&'tcx Session,");
  const session=find(tcx,"Session").owner;
  for(const method of ["instrument_coverage","instrument_coverage_branch","instrument_coverage_condition"])
    signature(session,"pub fn "+method+"(&self)->bool{");
  const cfg=b.child("cfg"),scope=b.child("scope");
  need(cfg&&scope,"builder definitions");
  signature(b,"struct Builder<'a,'tcx>{tcx:TyCtxt<'tcx>,");
  signature(b,"thir:&'a Thir<'tcx>,cfg:CFG<'tcx>,");
  signature(b,"hir_id:HirId,");
  inputMethod(ctx,scope,"impl<'a,'tcx> Builder<'a,'tcx>","fn source_info(&self,span:Span)->SourceInfo");
  for(const method of ["push(&mut self,block:BasicBlock,statement:Statement<'tcx>)","start_new_block(&mut self)->BasicBlock",
    "terminate(&mut self,block:BasicBlock,source_info:SourceInfo,kind:TerminatorKind<'tcx>,)->&mut Terminator<'tcx>",
    "goto(&mut self,origin:BasicBlock,source_info:SourceInfo,target:BasicBlock,)->&mut Terminator<'tcx>"])
    inputMethod(ctx,cfg,"impl<'tcx> CFG<'tcx>","fn "+method);
}

export function pointInputs(ctx:RecordIndex,d:Directives,tags:string[]){
  const s=ctx.scope,imports=new Set(["HirId","PointKind","CoverageKind","mir","thir","Statement","BasicBlock","SourceInfo","Builder"]);
  for(const u of d.uses){
    need(!u.vis&&!u.glob&&!u.extern&&imports.delete(u.local),"unexpected point import");
    if(u.local==="mir"||u.local==="thir"){
      need(u.path.join("::")==="rustc_middle::"+u.local,"IR module");
    }else same(s,u.path.join("::"),find(s,u.local));
  }
  need(!imports.size&&!d.modules.length&&s.primitive("bool")&&s.prelude("assert"),"missing point bindings");
  const b=find(s,"Builder").owner,key=find(s,"HirId"),stmt=find(s,"Statement"),info=find(s,"SourceInfo");
  scopedEquality(key,{});
  for(const v of ["BasicBlock","Statement","HirId","SourceInfo"])same(b,v,find(s,v));
  branchInputs(ctx,b);
  const marker=find(s,"CoverageKind"),point=find(s,"PointKind"),owner=marker.owner;
  const kind=find(s,"mir::StatementKind");
  same(stmt.owner,"StatementKind",kind);
  same(kind.owner,"CoverageKind",marker);
  same(owner,"HirId",key);
  signature(kind.owner,"StorageLive(Local),");
  signature(kind.owner,"Coverage(#[type_foldable(identity)]#[type_visitable(ignore)] CoverageKind,),");
  const points=choices(point),marks=choices(marker).get("Point")?.fields;
  need(owner===point.owner&&marks?.size===2&&marks.get("point_kind")?.type.join()==="PointKind"&&
    marks.get("hir_id")?.type.join()==="HirId"&&points.get("BranchOutcome")?.fields?.get("outcome")?.type.join()==="bool",
    "typed point payload");
  for(const name of tags){
    const unit=points.get(name);
    need(unit&&!unit.tuple&&!unit.fields,"unit point "+name);
  }
  need(ctx.load(owner)?.includes("export type PointKind = Variant<{"),"missing translated point declarations");
  const thir=find(s,"thir::ExprKind"),kinds=choices(thir);
  signature(thir.owner,"pub struct Expr<'tcx>{pub kind:ExprKind<'tcx>,");
  signature(thir.owner,"pub temp_scope_id:hir::ItemLocalId,pub span:Span,");
  need(find(s,"thir::ExprId").indexType&&kinds.get("ValueExpr")?.fields?.get("source")?.type.join()==="ExprId"&&
    kinds.get("Scope")?.fields?.get("value")?.type.join()==="ExprId"&&kinds.has("LogicalOp"),"typed expression wrappers");
  const rest=[...kinds.keys()].filter(k=>k!=="Scope"&&k!=="ValueExpr").map(x=>JSON.stringify(x)).join(" | ");
  const term=find(s,"mir::Terminator").owner;
  same(term,"Operand",find(s,"mir::Operand"));
  signature(term,"pub fn if_(cond:Operand<'tcx>,t:BasicBlock,f:BasicBlock)->TerminatorKind<'tcx>{TerminatorKind::SwitchInt{discr:cond,targets:SwitchTargets::static_if(0,f,t)}}");
  signature(kind.owner,"Copy(Place<'tcx>),");
  markerStatement(ctx,stmt.owner,owner);
  ctx.provide(s,"api",`import type { HirId } from "@rc2ts/collections";
export type { HirId } from "@rc2ts/collections";
export { type bool, assert } from "@rc2ts/compat";
import type { SourceInfo } from "@rc2ts/mir";
export type { SourceInfo } from "@rc2ts/mir";
import type { Statement } from "${ctx.relative(stmt.owner,"marker")}";
export { Statement } from "${ctx.relative(stmt.owner,"marker")}";
import type { CoverageKind as Mark, StatementKind } from "${ctx.relative(stmt.owner,"cov")}";
import type { PointKind as Point } from "${ctx.relative(owner)}";
import type { Place, Operand, TerminatorKind } from "@rc2ts/mir";
import { if_ } from "@rc2ts/mir";
export type BasicBlock = number;
export type PointKind = Point;
export const PointKind = {
${[...new Set(tags)].map(k=>"    "+k+": { tag: "+JSON.stringify(k)+", BranchOutcome: undefined },").join("\n")}
} as const;
export const CoverageKind = { Point(Point: Mark["Point"]): Mark { return {tag: "Point", Point}; } };
export const mir = {
    TerminatorKind: { if_ },
    Operand: { Copy<T>(data: Place<T>): Operand<T> { return {tag: "Copy", data}; } },
    StatementKind: { Coverage(Coverage: Mark): StatementKind<unknown> { return {tag: "Coverage", Coverage}; } },
};
export namespace mir {
    export type Place<T> = import("@rc2ts/mir").Place<T>;
}
export namespace thir {
    export type ExprId = number;
    export const ExprKind = {
        ValueExpr(source: ExprId) { return {tag:"ValueExpr", source, value:undefined} as const; },
        Scope(value: ExprId) { return {tag:"Scope", source:undefined, value} as const; },
        other(tag: Exclude<Expr<unknown>["kind"]["tag"], "ValueExpr" | "Scope">) {
            return {tag, source:undefined, value:undefined} as const;
        },
    };
    export interface Expr<T> {
        readonly span: SourceInfo["span"];
        readonly temp_scope_id: HirId["local_id"];
        readonly kind: {tag:"ValueExpr", source: ExprId} | {tag:"Scope", value: ExprId} | {tag: ${rest}};
    }
}
export interface Session {
    instrument_coverage(): boolean;
    instrument_coverage_branch(): boolean;
    instrument_coverage_condition(): boolean;
}
export interface CFG<T> {
    push(block: BasicBlock, statement: Statement<T>): void;
    start_new_block(): BasicBlock;
    terminate(block: BasicBlock, source_info: SourceInfo, kind: TerminatorKind<T>): void;
    goto(origin: BasicBlock, source_info: SourceInfo, target: BasicBlock): void;
}
export abstract class BuilderState<T> {
    abstract readonly tcx: {sess: Session};
    abstract readonly cfg: CFG<T>;
    abstract readonly thir: {at(id: thir.ExprId): thir.Expr<T>};
    abstract readonly hir_id: HirId;
    abstract source_info(span: SourceInfo["span"]): SourceInfo;
}
`);
  return ctx.relative(s,"api");
}

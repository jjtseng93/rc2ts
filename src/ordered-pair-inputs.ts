// Follow the same nested MIR slice and local HIR indices as the ordinary
// filter_map traversal. The parent iterator, span methods and HIR queries
// are borrowed from the caller. They cannot be replaced with query results
// inferred from the set of coverage markers.
import {basename} from "node:path";
import {definition} from "./expansion-bridge";
import {choices,enumerated,indexedSource,scopedEquality} from "./filtered-records";
import {binding} from "./flow-bindings";
import {sameBinding} from "./input-shapes";
import {signature} from "./lint-handler";
import {attributes,type RecordIndex} from "./record-index";
import {type Capture} from "./record-repetitions";
import {need} from "./traversal-model";

function except(tags:ReadonlyMap<string,unknown>,...ignore:string[]){
  return [...tags.keys()].filter(key=>!ignore.includes(key)).map(t=>JSON.stringify(t)).join(" | ")||"never";
}

export function orderedInputs(ctx:RecordIndex,a:Capture){
  const s=ctx.scope,program={ns:"mir",bodyType:"Body",rows:"statements",kind:"kind",source:"source_info",span:"span",valueType:"Span",
    graphType:"CoverageGraph",enumerate:"iter_enumerated",keyType:"BasicCoverageBlock",ids:"basic_blocks"};
  const {tags,index}=indexedSource(ctx,program);
  enumerated(ctx,program,index);
  const choicesByTag=choices(tags),entry=choicesByTag.get(a.mark)?.tuple;
  need(entry?.length===1,"MIR tuple variant");
  const at=attributes(entry[0]);
  need(at.attrs.every(t=>["type_foldable(identity)","type_visitable(ignore)"].includes(t.join("")))&&
    entry[0].slice(at.end).join("")==="CoverageKind","marked statement type");
  const marker=binding(s,"CoverageKind","enum"),point=binding(s,"PointKind","enum"),key=binding(s,"HirId","struct"),owner=marker.owner;
  need(owner===point.owner&&binding(s,"BasicCoverageBlock").owner===owner&&sameBinding(tags.owner.find(["CoverageKind"]),marker)&&
    sameBinding(owner.find(["HirId"]),key),"indexed variant origin");
  scopedEquality(key,{});
  const marks=choices(marker),points=choices(point);
  const fields=marks.get(a.inner)?.fields,condition=points.get(a.case)?.fields;
  need(fields?.size===2&&fields.get(a.pt)?.type.join()==="PointKind"&&fields.get(a.key)?.type.join()==="HirId"&&
    condition?.size===1&&condition.get(a.outcome)?.type.join()==="bool","indexed pairing fields");
  const generated=ctx.load(owner);
  need(generated&&generated.includes("export type CoverageKind = Variant<{")&&generated.includes("export type PointKind = Variant<{")&&
    generated.includes(a.case+": { "+a.outcome+": bool }")&&generated.includes("BasicCoverageBlock"),"translated marker family");
  const graph=definition(s,"CoverageGraph","struct",s.id.split("::").slice(0,-1).join("::")+"::graph");
  need(sameBinding(graph.find(["BasicCoverageBlock"]),binding(s,"BasicCoverageBlock")),"consistent block IDs");
  const hir=definition(s,"hir::Node","enum","rustc_hir::hir");
  definition(s,"hir::ExprKind","enum",hir.id);
  signature(hir,"Expr(&'hir Expr<'hir>),");
  signature(hir,"LetStmt(&'hir LetStmt<'hir>),");
  signature(hir,"pub pat:&'hir Pat<'hir>,pub ty:Option<&'hir Ty<'hir>>,");
  signature(hir,"pub init:Option<&'hir Expr<'hir>>,pub els:Option<&'hir Block<'hir>>,");
  signature(hir,"pub init:&'hir Expr<'hir>,");
  signature(hir,"pub struct Expr<'hir>{#[stable_hash(ignore)]pub hir_id:HirId,pub kind:ExprKind<'hir>,pub span:Span,");
  signature(hir,"Unary(UnOp,&'hir Expr<'hir>),");
  signature(hir,"Cast(&'hir Expr<'hir>,&'hir Ty<'hir>),");
  signature(hir,"Let(&'hir LetExpr<'hir>),");
  const nodes=choices(binding(hir,"Node")),kinds=choices(binding(hir,"ExprKind"));
  need(sameBinding(hir.find(["HirId"]),key)&&sameBinding(hir.find(["UnOp"]),binding(s,"UnOp")),"HIR fields");
  signature(definition(s,"UnOp","enum","rustc_ast::ast"),"pub enum UnOp{Deref,Not,Neg,}");
  const tcx=definition(s,"TyCtxt","struct","rustc_middle::ty::context"),map=tcx.parent?.()?.parent?.()?.child("hir")?.child("map");
  signature(map,"pub fn hir_node(self,id:HirId)->Node<'tcx>{");
  signature(map,"pub fn hir_parent_iter(self,current_id:HirId)->impl Iterator<Item=(HirId,Node<'tcx>)>{");
  signature(map,"pub fn hir_span(self,hir_id:HirId)->Span{");
  signature(definition(s,"Span","struct","rustc_span::span_encoding").parent?.(),"pub fn to(self,end:Span)->Span{");
  signature(definition(s,"FxIndexMap","type","rustc_data_structures::fx"),"pub type FxIndexMap<K,V>=indexmap::IndexMap<K,V,FxBuildHasher>;");
  need(s.find(["mem"])?.external==="core::mem"&&s.find(["mem","swap"])?.external==="core::mem::swap","swap origin");
  const origin=ctx.relative(owner),api=ctx.relative(owner,"api");
  ctx.provide(s,"api",`import type { ScanRows, PeekRows } from "@rc2ts/collections";
export { ScopedMap as FxIndexMap, scopedEq as eq, swapPair as mem, type Vec } from "@rc2ts/collections";
export { None, Some, type Option } from "@rc2ts/compat";
import type { BasicCoverageBlock, CoverageKind } from "${origin}";
import type { HirId } from "${api}";
export type { HirId } from "${api}";
export interface CoverageGraph {
    iter_enumerated(): Iterable<[BasicCoverageBlock, { basic_blocks: number[] }]>;
}
export interface Span { to(end: Span): Span }
export namespace mir {
    export type StatementKind = {tag:"${a.mark}", ${a.mark}:CoverageKind} | {${a.mark}?:never,tag:${except(choicesByTag,a.mark)}};
    export interface Statement { kind: StatementKind }
    export interface Body<T> { basic_blocks: readonly { statements: ScanRows<Statement> }[] }
}
export const UnOp = { Not: "Not" } as const;
export const hir = { Node: { Expr: "Expr" } } as const;
export namespace hir {
    interface Input { hir_id: HirId; span: Span }
    export type ExprKind =
        | {tag:"Unary", op:"Deref"|"Not"|"Neg", not_arg: Input}
        | {tag:"Cast", cast_arg: Input}
        | {tag:"Let", let_expr:{init: Input}}
        | {tag:${except(kinds,"Unary","Cast","Let")}};
    export type Node =
        | {tag:"Expr", Expr: Input & {kind: ExprKind}}
        | {tag:"LetStmt", LetStmt:{pat:{span:Span}, init: Input|null, els:object|null}}
        | {tag:${except(nodes,"Expr","LetStmt")}};
}
export interface TyCtxt<T> {
    hir_node(id: HirId): hir.Node;
    hir_span(id: HirId): Span;
    hir_parent_iter(id: HirId): Pick<PeekRows<[HirId,hir.Node]>, "peekable">;
}
`);
  // The helper supplies only typed pattern keys for matching an actual
  // translated value. Discriminants are read from the resolved owner.
  const constants=(name:string,keys:Map<string,unknown>)=>"export const "+name+" = { "+
    [...keys.keys()].map(k=>k+": "+JSON.stringify(k)).join(", ")+" } as const;";
  return ctx.provide(owner,"cases",[
    'export type { BasicCoverageBlock } from "./'+basename(owner.file,".rs")+'";',
    constants(marker.name,marks),constants(point.name,points),""
  ].join("\n"));
}

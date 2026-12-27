import {groups} from "./fragment";
import {analysisDefaults} from "./analysis-defaults";
import {indexedEffect} from "./effect-types";
import {binding} from "./flow-bindings";
import {signature} from "./lint-handler";
import {preorderView} from "./preorder-view";
import type {RecordIndex} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {publicField} from "./visitor-body";
import {substitute} from "./visitor-walker";

// Cursor storage is borrowed from the caller. Resolve its field and method
// contracts in the original Rust scopes before providing TS-only input types.
export function cursorInputs(ctx:RecordIndex,n:Capture){
  const s=ctx.scope,root=binding(s,n.index,"struct").owner;
  const analysis=binding(s,n.analysisType,"trait"),direction=binding(s,n.directionType,"trait");
  const results=binding(s,n.resultType,"struct"),walk=s.find([n.module,n.path,n.reach]);
  if(walk?.kind!=="fn"||walk.name!==n.reach||walk.owner.parent?.()!==root||
    s.find([n.module,n.index])?.owner!==root||binding(s,n.location,"struct").owner!==root||
    s.find(["DenseBitSet"])?.owner.id!=="rustc_index::bit_set")throw SyntaxError("expected cursor graph");
  const {a,contract,spec}=preorderView(ctx,root,walk.owner,n.reach);
  if(a.index!==n.index||a.bodyType!==n.bodyType||a.start!==n.start)throw SyntaxError("cursor reachability");
  n.entry=a.entry;
  n.header=a.header;
  n.headerType=a.headerType;
  n.blocks=a.blocks;
  const effect=indexedEffect(ctx,n.tag,n.key);
  for(const [k,v] of Object.entries(effect.n)){
    if(n[k]&&n[k]!==v)throw SyntaxError("cursor ordinal "+k);
    n[k]=v;
  }
  const code=(line:string)=>substitute(line,n);
  const d=binding(root,n.entry,"struct");
  const methods=groups(root.source().tokens,"impl",n.bodyType).flatMap(g=>groups(g.body,"fn",n.lastLoc));
  if(methods.length!==1)throw SyntaxError("missing terminator location");
  requireShape(methods[0].tokens,"pub fn @lastLoc(&self,@bb:@index)->@location{@location{@block:@bb,@offset:self[@bb].@statements.len()}}",n);
  requireShape(publicField(d,n.statements).type,"ThinVec<@stmt<'@region>>",n);
  signature(root,code("pub struct @location { pub @block: @index, pub @offset: usize, }"));
  signature(root,code("pub fn @firstLoc(self)->@location{@location{@block:self,@offset:0}}"));
  if(!root.source().items.get(n.location)?.attrs.some(a=>a[0]==="derive"&&a.includes("Ord")))
    throw SyntaxError("unordered location");
  signature(analysis.owner,code("type @domain: Clone + JoinSemiLattice;"));
  signature(analysis.owner,code("type @direction: @directionType = Forward;"));
  signature(analysis.owner,code("fn @bottom(&self, body: &mir::@bodyType<'tcx>) -> Self::@domain;"));
  signature(analysis.owner,code("fn @apply<'mir>(&self,state:&mut Self::@domain,block:@index,block_data:&'mir @entry<'tcx>,idx:@key,)"));
  signature(results.owner,code("pub struct @resultType<'tcx,A> where A: @analysisType<'tcx>, { pub @analysis:A,pub @entries:EntryStates<A::@domain>, }"));
  signature(results.owner,code("pub type EntryStates<D> = IndexVec<@index,D>;"));
  signature(direction.owner,code("const @forward:bool; const @backward:bool=!Self::@forward;"));
  signature(direction.owner,code("fn @first(block_data:&mir::@entry<'_>)->@key;"));
  signature(direction.owner,code("fn @next(idx:@key)->@key;"));
  const view=analysisDefaults(analysis.owner,n,ctx.relative(s,"imports"));
  const local=ctx.inputs(s,[
    'import type { '+n.analysisType+' } from '+JSON.stringify(ctx.relative(s,"analysis"))+';',
    'import type { Indexed } from "@rc2ts/collections";',
    'import type { '+n.key+' } from '+JSON.stringify(effect.spec)+';',
    'import type * as graph from '+JSON.stringify(contract)+';',
    'import type { '+n.stmt+' } from '+JSON.stringify(ctx.typeImport(s,[n.module,n.stmt],true))+';',
    code(`export type @index = graph.@index;
export interface @location { @block: @index; @offset: number }
export interface @entry<$@life> extends graph.@entry<$@life> {
    @statements: readonly @stmt<$@life>[];
}
export interface @bodyType<$@life> extends graph.@bodyType<$@life> {
    @blocks: Pick<Indexed<@index, @entry<$@life>>, "at" | "len">;
    @lastLoc(bb: @index): @location;
}
export interface Domain { clone_from(other: this): void }
export interface @directionType<$@life> {
    readonly @forward: boolean;
    readonly @backward: boolean;
    @first(data: @entry<$@life>): @key;
    @next(idx: @key): @key;
}
export interface @resultType<$@life, @generic extends @analysisType<$@life>> {
    @analysis: @generic;
    @entries: Pick<Indexed<@index, @generic["@domain"]>, "at">;
}
`)
  ].join("\n"));
  const mir=ctx.provide(s,"graph",[
    'export type { '+n.headerType+' } from '+JSON.stringify(contract)+';',
    'export type { '+n.stmt+' } from '+JSON.stringify(ctx.typeImport(s,[n.module,n.stmt],true))+';',
    'export * as '+n.path+' from '+JSON.stringify(spec)+';',
    'export { '+n.start+' } from '+JSON.stringify(contract)+';',
    'export type { '+[n.index,n.entry,n.bodyType].join(", ")+' } from '+JSON.stringify(local)+';',""
  ].join("\n"));
  const analysisSpec=ctx.provide(s,"analysis",view.ts);
  ctx.provide(s,"imports",[
    'export { '+n.analysisType+' } from '+JSON.stringify(analysisSpec)+';',
    'export * as '+n.module+' from '+JSON.stringify(mir)+';',
    'export { DenseBitSet, Ordering, Ord } from "@rc2ts/collections";',
    'export { assert, debug_assert_eq, type Option, Some, None } from "@rc2ts/compat";',
    'export { '+n.tag+', '+n.build+', type '+n.key+' } from '+JSON.stringify(effect.spec)+';',
    'export type { '+[n.index,n.entry,n.location,"Domain",n.directionType,n.resultType].join(", ")+' } from '+JSON.stringify(local)+';',""
  ].join("\n"));
}

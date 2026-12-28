import {analysisDefaults} from "./analysis-defaults";
import {indexedEffect} from "./effect-types";
import {binding} from "./flow-bindings";
import {groups,item} from "./fragment";
import {sameBinding} from "./input-shapes";
import {signature} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {variantMap} from "./variant-map";
import {publicField} from "./visitor-body";
import {substitute} from "./visitor-walker";

function need(test:unknown,message:string):asserts test{
  if(!test)throw SyntaxError("unverified local analysis "+message);
}

// ProjectionElem::is_indirect is a pure discriminant predicate. Only emit
// the inline form after checking both this method and the caller on Place.
export function indirectProjection(ctx:RecordIndex,n:Capture){
  const s=ctx.scope,place=binding(s,"Place","struct"),list=binding(place.owner,"List","type");
  const statement=binding(s,n.stmt,"struct").owner;
  const impl=(type:string)=>{
    const defs=groups(statement.source().tokens,"impl",type).filter(g=>g.body.includes(n.indirect));
    need(defs.length===1&&sameBinding(statement.find([type]),binding(s,type)),"place methods");
    return item(defs[0].body,"fn",n.indirect);
  };
  requireShape(publicField(place,n.localField).type,"@localType",n);
  requireShape(impl("Place").tokens,`pub fn @indirect(&self)->bool{
    self.@projection.iter().any(|@elem|@elem.@indirect())
  }`,n);
  requireShape(publicField(place,n.projection).type,"&'@life List<PlaceElem<'@life>>",n);
  signature(list.owner,"pub type List<T>=RawList<(),T>;");
  signature(list.owner,"impl<H,T>Deref for RawList<H,T>{type Target=[T];#[inline(always)]fn deref(&self)->&[T]{self.as_ref()}}");
  signature(place.owner,"pub type PlaceElem<'tcx>=ProjectionElem<Local,Ty<'tcx>>;");
  requireShape(impl("ProjectionElem").tokens,`pub fn @indirect(&self)->bool{match self{
    Self::@deref|Self::@phantom=>true,
    Self::Field(_,_)|Self::Index(_)|Self::OpaqueCast(_)|Self::ConstantIndex{..}|Self::Subslice{..}|
    Self::Downcast(_,_)|Self::UnwrapUnsafeBinder(..)|Self::Wrap(_)=>false,
  }}`,n);
  return list;
}

export function localDomain(ctx:RecordIndex,n:Capture){
  const s=ctx.scope,analysis=binding(s,n.analysisType,"trait"),owner=analysis.owner;
  const root=binding(s,n.bodyType,"struct").owner;
  const direction=binding(owner,"Direction","trait"),forward=binding(owner,"Forward","struct");
  const local=binding(s,n.localType,"struct"),dense=binding(s,"DenseBitSet","struct");
  need(local.owner===root&&local.indexType&&dense.owner.id==="rustc_index::bit_set"&&
    binding(s,n.killType,"trait").owner===owner&&sameBinding(owner.find(["DenseBitSet"]),dense),"bit set");
  need(forward.owner===direction.owner&&ctx.recordExport?.(direction.owner,"Direction","export class Direction {")&&
    ctx.recordExport?.(direction.owner,"Forward","export const Forward = new Direction("),"direction");
  const code=(line:string)=>substitute(line,n);
  signature(owner,code(`impl<T:Idx> @killType<T> for DenseBitSet<T>{
    fn gen_(&mut self,elem:T){self.insert(elem);}
    fn @kill(&mut self,elem:T){self.remove(elem);}
  }`));
  signature(root,code("impl<'tcx> HasLocalDecls<'tcx> for @bodyType<'tcx>{#[inline]fn @locals(&self)->&LocalDecls<'tcx>{&self.@locals}}"));
  const body=binding(s,n.bodyType,"struct");
  requireShape(publicField(body,n.locals).type,"IndexVec<@localType,LocalDecl<'@life>>",n);
  requireShape(publicField(body,n.blocks).type,"BasicBlocks<'@life>",n);
  const stmt=binding(s,n.stmt,"struct"),term=binding(s,n.headerType,"struct");
  requireShape(publicField(stmt,n.kind).type,"@stmtKind<'@life>",n);
  requireShape(publicField(term,n.kind).type,"@termKind<'@life>",n);
  const list=indirectProjection(ctx,n);
  const tags=new Set([n.valueKind,n.borrowKind]);
  const provider=(kind:string,nested?:Set<string>)=>{
    const b=binding(s,kind,"enum");
    const v=variantMap(ctx,b,{tags:nested,list,fields:nested&&new Set([n.stmtKind,n.valueKind])});
    if(nested){
      const required=[n.assign,n.dead];
      need(required.every(k=>v.arities.get(k)===1),"single payload variants");
      v.ts='import {requireFields} from "@rc2ts/compat";\n'+v.ts+
        'export const guard = requireFields('+kind+', '+required.map(k=>JSON.stringify(k)).join(", ")+');\n';
    }
    checkSimilarity(b.owner.id+"::"+kind,v.source,v.ts);
    const spec=ctx.provide(b.owner,"places."+kind+[...nested??[]].map(x=>"."+x).join(""),v.ts);
    return {spec,v};
  };
  const {spec:statement}=provider(n.stmtKind,tags),{spec:terminator,v}=provider(n.termKind);
  const effect=indexedEffect({...ctx,scope:owner},"Effect","EffectIndex");
  const defaults=analysisDefaults(owner,{
    ...effect.n,analysisType:n.analysisType,domain:n.domain,apply:"apply_effect",index:"BasicBlock",entry:"BasicBlockData",
    direction:"Direction",directionType:"Direction",location:n.location,bodyType:n.bodyType,block:"block",bottom:n.bottom,
    headerType:n.headerType,header:n.header,stmt:n.stmt,statements:n.statements
  },ctx.relative(s,"api"),true);
  const dir=ctx.link(direction.owner);
  const path=ctx.relative(direction.owner,"imports");
  const visitor=binding(direction.owner,"ResultsVisitor","trait").owner;
  const input=ctx.inputs(s,[
    'import type { Indexed, DenseBitSet } from "@rc2ts/collections";',
    'import type { mir as graph, BasicBlock } from '+JSON.stringify(path)+';',
    'import type { mir as base } from '+JSON.stringify(ctx.relative(visitor,"imports"))+';',
    'import type { '+n.stmtKind+' } from '+JSON.stringify(statement)+';',
    'import type { '+n.termKind+' } from '+JSON.stringify(terminator)+';',
    'import type { '+n.localType+' } from '+JSON.stringify(ctx.typeImport(s,["rustc_middle","mir",n.localType],true))+';',
    'export type { '+n.localType+' };',
    'export type { Operand } from '+JSON.stringify(ctx.typeImport(s,["rustc_middle","mir","Operand"],true))+';',
    'export type { CallReturnPlaces } from '+JSON.stringify(ctx.typeImport(s,["rustc_middle","mir","CallReturnPlaces"],true))+';',
    code(`export type TerminatorEdges<$mir,$tcx> = graph.TerminatorEdges<$mir,$tcx>;
export type SwitchTargets = graph.SwitchTargets;
export type Domain = DenseBitSet<@localType>;
export type @stmt<$@life> = base.@stmt<$@life> & { @kind: @stmtKind<$@life> };
export interface @headerType<$@life> extends graph.@headerType<$@life> { @kind: @termKind<$@life> }
export interface BasicBlockData<$@life> extends graph.BasicBlockData<$@life> {
    @statements: readonly @stmt<$@life>[];
    @header: @headerType<$@life>;
}
export interface @bodyType<$@life> extends graph.@bodyType<$@life> {
    @blocks: graph.@bodyType<$@life>["@blocks"] & {values():readonly BasicBlockData<$@life>[]};
    @locals: readonly unknown[];
}
`)
  ].join("\n"));
  ctx.provide(s,"api",[
    'export type * as mir from '+JSON.stringify(input)+';',
    'export type { BasicBlockData, Domain } from '+JSON.stringify(input)+';',
    'export type { BasicBlock, Location, SwitchTargetIndex } from '+JSON.stringify(path)+';',
    'export { Effect, type EffectIndex } from '+JSON.stringify(effect.spec)+';',
    'export { Direction, Forward } from '+JSON.stringify(dir)+';',
    'export { type Option, None } from "@rc2ts/compat";',""
  ].join("\n"));
  const base=ctx.provide(s,"analysis",defaults.ts);
  ctx.provide(s,"imports",[
    'export type Tag = {readonly tag: string};',
    'export type _ = unknown;',
    'export { DenseBitSet } from "@rc2ts/collections";',
    'export type { '+[n.localType,n.bodyType,n.stmt,n.headerType].join(", ")+' } from '+JSON.stringify(input)+';',
    'export type { '+n.location+' } from '+JSON.stringify(path)+';',
    'export { '+[n.stmtKind,...tags,"guard"].join(", ")+' } from '+JSON.stringify(statement)+';',
    'export { '+n.termKind+' } from '+JSON.stringify(terminator)+';',
    'export { '+n.analysisType+' } from '+JSON.stringify(base)+';',""
  ].join("\n"));
  return v;
}

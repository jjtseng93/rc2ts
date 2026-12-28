// Cache the explicit clauses of a DefId. Lookup is lazy and a failed
// query (including a failed binder assertion) must not populate the cache.
import {basename,dirname} from "node:path";
import {implementationItems} from "./associated-impl-syntax";
import {earlyBinder} from "./early-binder";
import {definition,distinct} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {arms} from "./query-patterns";
import {members} from "./receiver-types";
import {memberName,typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";
import {substitute} from "./visitor-walker";

function dependencies(ctx:RecordIndex){
  const s=ctx.scope,helper=s.find(["RequiredClauses"]),insert=s.find(["insert_outlives_clause"]);
  need(helper?.kind==="type"&&helper.name==="RequiredClauses"&&insert?.kind==="fn"&&insert.name==="insert_outlives_clause"&&
    helper.owner===insert.owner&&helper.owner===s.parent?.()?.child("utils")&&dirname(helper.owner.file)===dirname(s.file),"local clause imports");
  const loaded=ctx.load(helper.owner);
  need(loaded?.includes("export function insert_outlives_clause<")&&loaded.includes("export const RequiredClauses = FxIndexMap;"),"complete required clauses");
  const name=basename(helper.owner.file,".rs");
  distinct([name]);
  definition(s,"FxIndexMap","type","rustc_data_structures::fx");
  const def=definition(s,"DefId","struct","rustc_span::def_id");
  signature(def,"pub struct DefId{pub index:DefIndex,pub krate:CrateNum,}");
  signature(def,"pub fn is_local(self)->bool{self.krate==LOCAL_CRATE}");
  const tcx=definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  const queries=tcx.parent?.()?.parent?.()?.child("queries");
  for(const q of ["clauses_of","explicit_clauses_of"])signature(queries,"query "+q+"(key:DefId)->ty::GenericClauses<'tcx>{");
  signature(definition(s,"ty::GenericClauses","struct","rustc_middle::ty::generics"),"pub clauses:&'tcx[(Clause<'tcx>,Span)],");
  const pred=definition(s,"ty::ClauseKind","type","rustc_middle::ty::predicate");
  definition(s,"OutlivesClause","type",pred.id);
  signature(pred,"pub type ClauseKind<'tcx>=ir::ClauseKind<TyCtxt<'tcx>>;");
  signature(pred,"type Kind=ty::Binder<'tcx,ClauseKind<'tcx>>;fn kind(self)->Self::Kind{self.kind()}");
  const ir=definition(pred,"ir::ClauseKind","enum","rustc_type_ir::predicate_kind");
  signature(ir.parent?.()?.child("binder"),"pub fn skip_binder(self)->T{self.value}");
  const row=ir.source().items.get("ClauseKind")!.row;
  const variants=new Map(parts(row.slice(row.indexOf("{")+1,-1)).map(p=>[typeName(p[0]),p]));
  requireShape(variants.get("TypeOutlives")??[],"TypeOutlives(ty::OutlivesClause<I,I::Ty>)",{});
  requireShape(variants.get("RegionOutlives")??[],"RegionOutlives(ty::OutlivesClause<I,Region<I>>)",{});
  return {name,variants};
}

function bindings(helper:string,binder:string,tags:Row){
  return `import { impl, type EarlyBinder as Bound } from "${binder}";
import type { TyCtxt as Context, Ty, Region } from "./${helper}.types";
import type { RequiredClauses } from "./${helper}";
import { WordIndexMap } from "@rc2ts/collections";
export { unreachable } from "@rc2ts/compat";
export interface DefId {
    readonly krate: number;
    readonly index: number;
    is_local(): boolean;
}
export const FxIndexMap = {
    default<K extends DefId,V extends object>() {
        return new WordIndexMap<K,V>(k => k.krate, k => k.index)
    }
};
export namespace ty {
    export type EarlyBinder<I,T> = Bound<Context<I>,T>;
    export const EarlyBinder = new impl<Context<unknown>, RequiredClauses<unknown>>();
    export const ClauseKind = {
${tags.map(t=>'        '+t+': "'+t+'",').join("\n")}
    } as const;
}
export type Kind<I> =
    | {tag:"RegionOutlives", data:{a:Region<I>, b:Region<I>}}
    | {tag:"TypeOutlives", data:{a:Ty<I>, b:Region<I>}}
    | {tag:Exclude<keyof typeof ty.ClauseKind,"TypeOutlives" | "RegionOutlives">};
export interface Clauses<I> {
    readonly clauses: readonly {clause:{kind():{skip_binder():Kind<I>}}, span:bigint}[];
}
export interface TyCtxt<I> extends Context<I> {
    explicit_clauses_of(id: DefId): Clauses<I>;
    clauses_of(id: DefId): Clauses<I>;
}
`;
}

function dispatch(row:Row,variants:Map<string,Row>,a:Capture){
  const pending=new Set(variants.keys()),lines:Row=[];
  for(const arm of arms(row)){
    const b:Capture={...a};
    for(const p of arm.patterns){
      const tag=p[4],variant=variants.get(tag);
      need(variant&&pending.delete(tag),"clause pattern "+tag);
      lines.push("                    case ty.ClauseKind."+tag+":");
      if(["TypeOutlives","RegionOutlives"].includes(tag)){
        need(arm.patterns.length===1,"unpacked outlives clause");
        requireShape(p,"ty::ClauseKind::"+tag+"(OutlivesClause(@left,@right))",b);
        requireShape(arm.body,"insert_outlives_clause(@cx,@left.into(),@right,@span,&mut @required)",b);
        distinct([b.left,b.right,b.cx,b.span,b.required,"kind","insert_outlives_clause"]);
        lines.push(substitute(`                    {
                        let {a: @left, b: @right} = kind.data;
                        insert_outlives_clause(@cx, @left.into(), @right, @span, @required)
                        break
                    }`,b));
      }else{
        const arity=parts(variant.slice(2,-1)).length;
        need(variant[1]==="("&&variant.at(-1)===")"&&arity>0,"tuple clause variant");
        const args=p[6]===".."?"..":Array(arity).fill("_").join(",");
        requireShape(p,"ty::ClauseKind::"+tag+"("+args+")",b);
      }
    }
    if(!arm.body.length)lines.push("                        break");
    else if(arm.body[0]!=="insert_outlives_clause"){
      requireShape(arm.body,"unreachable!()",b);
      lines.push("                        unreachable()");
    }else need(["TypeOutlives","RegionOutlives"].includes(arm.patterns[0][4]),"unexpected clause insertion");
  }
  need(!pending.size,"exhaustive clauses");
  return lines;
}

export function boundClauses(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["RequiredClauses","EarlyBinder","insert_outlives_clause","or_insert_with"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["struct","impl"]);
  need(plan?.items.map(i=>i.kind).join()==="struct,impl","bound clause cache");
  const {items:[head,impl],groups,notes}=plan,ctx=resolve.recordIndex(),imports=groups.flat(),module=basename(ctx.scope.file,".rs");
  const paths=["rustc_data_structures::fx::FxIndexMap","rustc_hir::def_id::DefId","rustc_middle::ty",
    "rustc_middle::ty::OutlivesClause","rustc_middle::ty::TyCtxt","super::utils"];
  need(paths.length===imports.length&&imports.every((u,i)=>u.path.join("::")===paths[i]&&u.glob===(i===5)&&
    (i===5||u.local===u.path.at(-1)))&&ctx.scope.prelude("Debug"),"clause bindings");
  const a:Capture={};
  requireShape(head.d.row,`#[derive(Debug)]pub(crate)struct @table<'@lt>{
    @map:FxIndexMap<DefId,ty::EarlyBinder<'@lt,RequiredClauses<'@lt>>>,}`,a);
  const implRow=impl.d.row,open=implRow.indexOf("{");
  requireShape(implRow.slice(0,open),"impl<'@lt>@table<'@lt>",a);
  const fn=[...members(implRow,open)];
  need(fn.length===2,"two cache methods");
  requireShape(fn[0].row,"pub(crate)fn @init()->@table<'@lt>{@table{@map:FxIndexMap::default()}}",a);
  const row=fn[1].row,start=row.indexOf("match"),end=row.indexOf("{",start)+1,tail=row.lastIndexOf("EarlyBinder")-4;
  requireShape(row.slice(0,end),`pub(crate)fn @query(&mut self,@cx:TyCtxt<'@lt>,@id:DefId,)->&ty::EarlyBinder<'@lt,RequiredClauses<'@lt>>{
    self.@map.entry(@id).or_insert_with(||{
      let @clauses=if @id.is_local(){@cx.explicit_clauses_of(@id)}else{@cx.clauses_of(@id)};
      let mut @required=RequiredClauses::default();
      for &(@clause,@span) in @clauses.clauses{match @clause.kind().skip_binder(){`,a);
  requireShape(row.slice(tail),"}}ty::EarlyBinder::bind_iter(@required)})}",a);
  distinct([module]);distinct([a.table,a.map,a.query,a.cx,a.id,a.clauses,a.required,a.clause,a.span,"self","ty","kind",
    "FxIndexMap","DefId","TyCtxt","RequiredClauses","insert_outlives_clause","unreachable"]);
  const {name,variants}=dependencies(ctx),cases=dispatch(row.slice(end,tail),variants,a);
  const {spec}=earlyBinder(ctx);
  ctx.provide(ctx.scope,"types",bindings(name,spec,[...variants.keys()]));
  const at=impl.at+open+1;
  return ['import { FxIndexMap, DefId, ty, TyCtxt, unreachable } from "./'+module+'.types";',
    'import { RequiredClauses, insert_outlives_clause } from "./'+name+'";',"",...notes(head.at+1),
    substitute(`export class @table<$@lt> {
    private @map = FxIndexMap.default<DefId, ty.EarlyBinder<$@lt, RequiredClauses<$@lt>>>();`,a),"",
    ...notes(at+1),substitute(`    static ${memberName(a.init)}<$@lt>(): @table<$@lt> {
        return new @table()
    }`,a),"",...notes(at+fn[0].row.length+1),substitute(`    @query(
        @cx: TyCtxt<$@lt>,
        @id: DefId,
    ): ty.EarlyBinder<$@lt, RequiredClauses<$@lt>> {
        let self = this;
        return self.@map.entry(@id).or_insert_with(() => {
            let @clauses = @id.is_local()
                ? @cx.explicit_clauses_of(@id)
                : @cx.clauses_of(@id);
            let @required: RequiredClauses<$@lt> = RequiredClauses.default();`,a),
    ...notes(at+fn[0].row.length+start).map(n=>"            "+n),
    substitute(`            for (let {${a.clause==="clause"?"":"clause: "}@clause, ${a.span==="span"?"":"span: "}@span} of @clauses.clauses) {
                let kind = @clause.kind().skip_binder();
                switch (kind.tag) {`,a),...cases,substitute(`                }
            }
            return ty.EarlyBinder.bind_iter(@required)
        })
    }
}`,a),...notes(Infinity),""].join("\n");
}

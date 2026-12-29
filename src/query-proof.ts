// Recognize fast paths that inspect a borrowed clause under a binder.
// Only query a bound after selecting the appropriate language item.
import {dirname,relative,resolve,sep} from "node:path";
import {print,read,type Captures} from "./choice-head";
import {binding} from "./flow-bindings";
import {obligationConstructor} from "./inherent-cast";
import type {Row} from "./item-syntax";
import {signature,variantTags} from "./lint-handler";
import {languageTable} from "./lint-item";
import {verifyEvent} from "./linked-schema";
import {find,same} from "./query-contract";
import {stringToken} from "./record-code";
import type {RecordIndex,RecordScope} from "./record-index";
import {projectionUses} from "./record-projection";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

function inputTypes(ctx:RecordIndex,s:RecordScope,inputs:string){
  const ty=binding(s,"TyCtxt","struct").owner.parent?.();
  need(ty?.id==="rustc_middle::ty","compiler context");
  const context=binding(s,"TyCtxt","struct").owner;
  signature(context.child("impl_interner"),"type TraitId=DefId;");
  const def=binding(s,"DefId","struct"),id=def.owner.source().items.get(def.name);
  need(id?.attrs.some(a=>a[0]==="derive"&&a.includes("PartialEq")),"DefId equality");
  signature(def.owner,"pub index:DefIndex,");
  signature(def.owner,"pub krate:CrateNum,");
  const p=find(s,"ty::Predicate").owner;
  signature(p,"pub fn kind(self)->ty::Binder<'tcx,PredicateKind<'tcx>>{");
  signature(p,"pub type PredicateKind<'tcx>=ir::PredicateKind<TyCtxt<'tcx>>;");
  signature(p,"pub type ClauseKind<'tcx>=ir::ClauseKind<TyCtxt<'tcx>>;");
  const kind=find(p,"ir::PredicateKind").owner;
  signature(kind,"Clause(ClauseKind<I>),");
  signature(kind,"Trait(ty::TraitClause<I>),");
  signature(kind,"WellFormed(I::Term),");
  const tr=find(p,"ir::TraitClause").owner;
  same(s,"ty::ClausePolarity",binding(tr,"ClausePolarity","enum"));
  signature(tr,"pub polarity:ClausePolarity,");
  signature(tr,"pub fn self_ty(self)->I::Ty{");
  signature(tr,"pub fn def_id(self)->I::TraitId{");
  signature(find(p,"ir::Binder").owner,"pub fn skip_binder(self)->T{");
  const kinds=find(p,"ir::TyKind").owner;
  same(s,"ty::PredicateKind",binding(p,"PredicateKind","type"));
  same(s,"ty::ClauseKind",binding(p,"ClauseKind","type"));
  const t=ty.child("sty");
  signature(t,"pub fn has_trivial_sizedness(self,tcx:TyCtxt<'tcx>,sizedness:SizedTraitKind)->bool{");
  signature(t,"pub fn kind(self)->TyKind<'tcx>{");
  signature(ty,"pub fn is_trivially_wf(&self,tcx:TyCtxt<'tcx>)->bool{");
  signature(ty,"pub fn caller_bounds(self,)->CallerBoundsAccessor<TyCtxt<'tcx>,impl Iterator<Item=ty::Clause<'tcx>>,NoClauses>{");
  signature(ty.parent?.()?.child("middle")?.child("lang_items"),"pub fn as_lang_item(self,def_id:DefId)->Option<LangItem>{");
  const bounds=find(p,"ir::CallerBoundsAccessor").owner;
  signature(bounds,"pub use iterator::CallerBoundsIterator;");
  signature(bounds,"pub trait CallerBoundsIterator<I,Iter>");
  signature(bounds.parent?.(),"pub use param_env::*;");
  signature(ty,"pub use rustc_type_ir::*;");
  signature(bounds,"pub fn trait_clauses(self,cx:I,)->CallerBoundsAccessor<I,Iter,TraitClauses<I,NoPolarityFilter,NoSelfTyFilter,");
  signature(bounds,"pub fn with_polarity(self,polarity:ClausePolarity,)->CallerBoundsAccessor<I,Iter,TraitClauses<I,ClausePolarity,S,T,F,O>>");
  signature(bounds,"pub fn with_self_ty(self,desired_self_ty:I::Ty,)->CallerBoundsAccessor<I,Iter,TraitClauses<I,P,SelfTyFilterFn<impl Fn(I::Ty)->bool>,T,F,O>,>");
  signature(bounds,"fn iter(self)->impl Iterator<Item=Self::Item>;");
  const size=binding(s,"SizedTraitKind","enum");
  signature(size.owner,"pub enum SizedTraitKind{Sized,MetaSized,}");
  const lang=languageTable(ctx,"LangItem","LangItem",s);
  return `import { LangItem } from "${lang}";
export { LangItem };
${variantTags(size.owner,size.name)}
${variantTags(tr,"ClausePolarity")}
${variantTags(kind,"PredicateKind","PredicateTag")}
${variantTags(kind,"ClauseKind")}
${variantTags(kinds,"TyKind")}
export const Param = TyKind.Param, Placeholder = TyKind.Placeholder;
export interface DefId { readonly krate: number; readonly index: number }
export function eqDefId(a: DefId, b: DefId) {
    return a.krate === b.krate && a.index === b.index;
}
export interface TyCtxt<tcx> {
    as_lang_item(def_id: DefId): LangItem | null;
}
export interface Ty<tcx> {
    has_trivial_sizedness(tcx: TyCtxt<tcx>, sizedness: SizedTraitKind): boolean;
    kind(): { tag: TyKind };
}
export interface TraitClause<tcx> {
    readonly polarity: ClausePolarity;
    self_ty(): Ty<tcx>;
    def_id(): DefId;
}
export interface Term<tcx> { is_trivially_wf(tcx: TyCtxt<tcx>): boolean }
export interface Binder<T> { skip_binder(): T }
export type Clause<tcx> =
    | {tag: ClauseKind.Trait; trait_pred: TraitClause<tcx>}
    | {tag: ClauseKind.WellFormed; term: Term<tcx>}
    | {tag: Exclude<ClauseKind, ClauseKind.Trait | ClauseKind.WellFormed>};
export type PredicateKind<tcx> =
    | {tag: PredicateTag.Clause; clause: Clause<tcx>}
    | {tag: Exclude<PredicateTag, PredicateTag.Clause>};
export interface Predicate<tcx> { kind(): Binder<PredicateKind<tcx>> }
export const PredicateKind = {
    Clause<tcx>(tag: ClauseKind.WellFormed, k: PredicateKind<tcx>) {
        if ("clause" in k && k.tag === PredicateTag.Clause && "term" in k.clause && k.clause.tag === tag)
            return k.clause.term;
        return null;
    },
};
export interface CallerBoundsIterator<tcx> { iter(): Iterable<Binder<TraitClause<tcx>>> }
export type ParamEnv<tcx> = import("${inputs}").ty.ParamEnv<tcx, {
    trait_clauses(tcx: TyCtxt<tcx>): {
        with_polarity(polarity: ClausePolarity): {
            with_self_ty(self: Ty<tcx>): CallerBoundsIterator<tcx>;
        };
    };
}>;
`;
}

export function predicateTypes(ctx:RecordIndex,s:RecordScope,inputs:string){
  need(s.id==="rustc_trait_selection::traits::util","predicate type owner");
  const path=relative(dirname(s.file),resolve(dirname(ctx.scope.file),inputs)).split(sep).join("/");
  const types=inputTypes(ctx,s,path.startsWith(".")?path:"./"+path);
  return ctx.provide(s,"ty",types);
}

function fastPath(ctx:RecordIndex,api:string,inputs:string,predicate:string){
  const {owner:s,name}=binding(ctx.scope,api,"fn"),d=s.source().items.get(name);
  need(d?.vis==="pub"&&!d.attrs.length&&s.prelude("Some")&&s.prelude("matches")&&!s.macro(["matches"]),"predicate helper");
  const a=read(d.row.slice(d.start),`fn @name<'@l>(
    @tcx:TyCtxt<'@l>,@predicate:ty::Predicate<'@l>,@param_env:ty::ParamEnv<'@l>,)->bool{
    if let ty::PredicateKind::Clause(ty::ClauseKind::Trait(@trait_pred))=@predicate.kind().skip_binder()
      && @trait_pred.polarity==ty::ClausePolarity::Positive {
      let @sizedness=match @tcx.as_lang_item(@trait_pred.def_id()){
        Some(LangItem::Sized)=>SizedTraitKind::Sized,
        Some(LangItem::MetaSized)=>SizedTraitKind::MetaSized,
        _=>return false,
      };
      if @trait_pred.self_ty().has_trivial_sizedness(@tcx,@sizedness){
        debug!(@@message);return true;
      }
      if matches!(@trait_pred.self_ty().kind(),ty::Param(_)|ty::Placeholder(_)){
        for @clause_pred in @param_env.caller_bounds().trait_clauses(@tcx)
            .with_polarity(ty::ClausePolarity::Positive).with_self_ty(@trait_pred.self_ty()).iter(){
          let @clause_pred=@clause_pred.skip_binder();
          if @clause_pred.def_id()==@trait_pred.def_id(){return true;}
        }
      }
    }
    false
  }`,{name:[name]});
  const log=stringToken(a.message[0]);
  need(log!==undefined&&!/[{}]/.test(log),"unresolved debug parameters");
  verifyEvent(s,"debug",a.message);
  same(s,"TyCtxt",binding(ctx.scope,"TyCtxt"));
  same(s,"ty::Predicate",find(ctx.scope,predicate));
  const names=["LangItem","ty","CallerBoundsIterator","SizedTraitKind","TyCtxt","debug"];
  const uses=projectionUses(s,new Map(names.map(id=>[id,{id,value:false}])));
  need(uses.order.length===names.length&&names.every(id=>uses.order.includes(id)),"fast path imports");
  const source=[...uses.lines,d.row.join(" ")].join("\n");
  const spec=predicateTypes(ctx,s,inputs);
  const local="./"+ctx.relative(s,"ty").split("/").at(-1);
  const ts=`import * as ty from "${local}";
import { LangItem, SizedTraitKind, TyCtxt } from "${local}";
import { debug } from "@rc2ts/host";
`+print(a,`
export function @name<@l>(
    @tcx: TyCtxt<@l>,
    @predicate: ty.Predicate<@l>,
    @param_env: ty.ParamEnv<@l>,
): boolean {
    const k = @predicate.kind().skip_binder();
    if ("clause" in k && k.tag === ty.PredicateTag.Clause &&
        "trait_pred" in k.clause && k.clause.tag === ty.ClauseKind.Trait) {
        const @trait_pred = k.clause.trait_pred;
        if (@trait_pred.polarity !== ty.ClausePolarity.Positive) return false;
        let @sizedness: SizedTraitKind;
        switch (@tcx.as_lang_item(@trait_pred.def_id())) {
            case LangItem.Sized: @sizedness = SizedTraitKind.Sized; break;
            case LangItem.MetaSized: @sizedness = SizedTraitKind.MetaSized; break;
            default: return false;
        }

        if (@trait_pred.self_ty().has_trivial_sizedness(@tcx, @sizedness)) {
            debug(MESSAGE)?.([]);
            return true;
        }

        const self = @trait_pred.self_ty().kind().tag;
        if (self === ty.Param || self === ty.Placeholder) {
            for (const @clause_pred of @param_env
                .caller_bounds()
                .trait_clauses(@tcx)
                .with_polarity(ty.ClausePolarity.Positive)
                .with_self_ty(@trait_pred.self_ty())
                .iter()
            ) {
                const clause = @clause_pred.skip_binder();
                if (ty.eqDefId(clause.def_id(), @trait_pred.def_id())) {
                    return true;
                }
            }
        }
    }

    return false;
}
`).replace("debug(MESSAGE)",()=>"debug("+JSON.stringify(log)+")");
  checkSimilarity(s.id+"::"+name,source,ts);
  return {spec,helper:ctx.provide(s,name,ts)};
}

export function proofQuery(ctx:RecordIndex,items:Row[],notes:Row[],resolve:(a:Captures)=>{queries:RecordScope;types:string}){
  const {scope}=ctx;
  const a=read(items[0],`impl<'@l>super::@trait<'@l> for @op<'@l>{
    type @output=();
    fn @fast(@infcx:&InferCtxt<'@l>,@key:&ParamEnvAnd<'@l,Self>,)->Option<Self::@output>{
      if @helper(@infcx.tcx,@key.value.@field,@key.param_env){return Some(());}
      if let ty::PredicateKind::Clause(ty::ClauseKind::WellFormed(@term))=@key.value.@field.kind().skip_binder()
        && @term.is_trivially_wf(@infcx.tcx){return Some(());}
      None
    }
    fn @perform(@tcx:TyCtxt<'@l>,@input:CanonicalQueryInput<'@l,ParamEnvAnd<'@l,Self>>,)->
      Result<CanonicalQueryResponse<'@l,()>,NoSolution>{@tcx.@query(@input)}
  }`);
  const h=read(items[1],`pub fn @register<'@l>(@ocx:&ObligationCtxt<'_,'@l>,
    @key:ParamEnvAnd<'@l,@op<'@l>>,@cause:ObligationCause<'@l>,){
      let ParamEnvAnd{param_env,value:@op{@field}}=@key;
      @ocx.register_obligation(Obligation::new(@ocx.infcx.tcx,@cause,param_env,@field));
  }`,{op:a.op,field:a.field});
  const {queries,types}=resolve(a),op=scope.find(a.op),owner=op?.owner.parent?.();
  need(op?.kind==="struct"&&owner&&op.name===a.op[0],"canonical goal definition");
  const d=op.owner.inlineSource?.(owner)?.items.get(op.name);
  need(d?.vis==="pub","query field definition");
  read(d.row.slice(d.start),"struct @op<'@l>{pub @field:Predicate<'@l>,}",a);
  const pred=find(scope,"ty::Predicate");
  same(op.owner,"Predicate",pred);
  const goal="CanonicalTypeOp"+op.name+"Goal";
  signature(owner,"pub type "+goal+"<'tcx>=CanonicalQueryInput<'tcx,ty::ParamEnvAnd<'tcx,type_op::"+op.name+"<'tcx>>>;");
  signature(queries,"query "+a.query[0]+"(goal:"+goal+"<'tcx>)->Result<&'tcx Canonical<'tcx,canonical::QueryResponse<'tcx,()>>,NoSolution,>{");
  signature(binding(scope,"InferCtxt").owner,"pub tcx:TyCtxt<'tcx>,");
  const ob=binding(scope,"Obligation","struct"),ocx=binding(scope,"ObligationCtxt","struct").owner;
  same(ob.owner,"ObligationCause",binding(scope,"ObligationCause"));
  same(ob.owner,"ty::ParamEnv",find(scope,"ty::ParamEnv"));
  same(ob.owner,"ty::Predicate",pred);
  same(ob.owner,"TyCtxt",binding(scope,"TyCtxt"));
  same(ocx,"PredicateObligation",binding(ob.owner,"PredicateObligation","type"));
  same(ocx,"InferCtxt",binding(scope,"InferCtxt"));
  signature(ocx,"pub infcx:&'a InferCtxt<'tcx>,");
  signature(ocx,"pub fn register_obligation(&self,obligation:PredicateObligation<'tcx>){");
  signature(ob.owner,"pub type PredicateObligation<'tcx>=Obligation<'tcx,ty::Predicate<'tcx>>;");
  const {ctor,inputs,cast,api}=predicatePath(ctx,ob,a.helper[0],"ty::Predicate");
  ctx.provide(scope,"imports",types+`
import * as ty from "${api.spec}";
import { Obligation } from "${ctor}";
export { Obligation, ty };
export type { ObligationCause } from "${inputs}";
export { UpcastFrom } from "${cast}";
export { ${a.helper[0]} } from "${api.helper}";
export { type Result, type Option, Some, None } from "@rc2ts/compat";
`+print(a,`export interface @op<tcx> { readonly @field: ty.Predicate<tcx> }
export interface TyCtxt<tcx> extends ty.TyCtxt<tcx> {
    @query(key: CanonicalQueryInput<tcx, ParamEnvAnd<tcx, @op<tcx>>>):
        Result<CanonicalQueryResponse<tcx, []>, NoSolution>;
}
export interface InferCtxt<tcx> { readonly tcx: TyCtxt<tcx> }
export interface ObligationCtxt<tcx> {
    readonly infcx: { readonly tcx: ty.TyCtxt<tcx> };
    register_obligation(obligation: Obligation<tcx, ty.Predicate<tcx>>): void;
}
`));
  return [...notes[0],print(a,`import { Obligation, ObligationCause, NoSolution, @op, ty, ParamEnvAnd, TyCtxt, InferCtxt, CanonicalQueryInput, CanonicalQueryResponse, ObligationCtxt, @helper, UpcastFrom, Option, Result, Some, None } from `)+JSON.stringify(ctx.relative(scope,"imports"))+print(a,`;
export type { @op };

export function @trait<@l>() {
    type Self = @op<@l>;
    type @output = [];
    return {
        @fast(
            @infcx: InferCtxt<@l>,
            @key: ParamEnvAnd<@l, Self>,
        ): Option<@output> {
            if (@helper(@infcx.tcx, @key.value.@field, @key.param_env)) {
                return Some([]);
            }

            const @term = ty.PredicateKind.Clause(ty.ClauseKind.WellFormed,
                @key.value.@field.kind().skip_binder());
            if (@term && @term.is_trivially_wf(@infcx.tcx)) {
                return Some([]);
            }

            return None;
        },
        @perform(
            @tcx: TyCtxt<@l>,
            @input: CanonicalQueryInput<@l, ParamEnvAnd<@l, Self>>,
        ): Result<CanonicalQueryResponse<@l, []>, NoSolution> {
            return @tcx.@query(@input);
        },
    };
}
`),...notes[1],print(h,`export function @register<@l>(
    @ocx: ObligationCtxt<@l>,
    @key: ParamEnvAnd<@l, @op<@l>>,
    @cause: ObligationCause<@l>,
) {
    let {param_env,value:$op}=@key;
    if(!("@field" in $op))throw TypeError();
    let {@field}=$op;
    @ocx.register_obligation(Obligation.new(@ocx.infcx.tcx, @cause, param_env, @field, UpcastFrom()));
}`)].join("\n");
}

export function predicatePath(ctx:RecordIndex,ob:ReturnType<typeof binding>,helper:string,predicate:string){
  const upper=binding(ob.owner,"Upcast","trait");
  signature(upper.owner,"impl<I,T,U> Upcast<I,U> for T where U:UpcastFrom<I,T>,{fn upcast(self,interner:I)->U{U::upcast_from(self,interner)}}");
  signature(upper.owner,"impl<I,T> UpcastFrom<I,T> for T{fn upcast_from(from:T,_tcx:I)->Self{from}}");
  need(ctx.recordExport?.(upper.owner,"UpcastFrom","export function UpcastFrom<I, T>()"),"missing identity cast");
  const cast=ctx.link(upper.owner);
  const {ctor,inputs}=obligationConstructor(ctx,ob,"with_depth",cast);
  const api=fastPath(ctx,helper,inputs,predicate);
  return {ctor,inputs,cast,api};
}

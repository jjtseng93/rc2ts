import {thinVector} from "./attr-build-model";
import {definition} from "./expansion-bridge";
import {obligationConstructor} from "./inherent-cast";
import {signature} from "./lint-handler";
import {find,same} from "./query-contract";
import type {RecordIndex,RecordScope} from "./record-index";
import {need} from "./traversal-model";

// Both the selection context and the complete trait use the interner's
// associated constructor and the concrete TraitRef -> Predicate upcast.
export function requireTraitRef(scope:RecordScope){
  const reference=definition(scope,"ty::TraitRef","type","rustc_middle::ty::predicate");
  signature(reference,"pub type TraitRef<'tcx>=ir::TraitRef<TyCtxt<'tcx>>;");
  const ir=definition(reference,"ir::TraitRef","struct","rustc_type_ir::predicate");
  signature(ir,"pub fn new(interner:I,trait_def_id:I::TraitId,args:impl IntoIterator<Item:Into<I::GenericArg>>,)->Self");
  signature(reference,"impl<'tcx> UpcastFrom<TyCtxt<'tcx>,TraitRef<'tcx>> for Predicate<'tcx>");
}

// Keep formatting stable for projections used by callers with partial
// solvers. They require just these two abstract methods plus the default.
export function evaluation(lt:string,engine:string,errors:string,infer:string,result:string,attempt:string,collect:string,evaluate:string,has:string){
  return `    abstract ${attempt}(${infer}: InferCtxt<${lt}>): ${engine}<${errors}>;
    abstract ${collect}(${infer}: InferCtxt<${lt}>): ${engine}<${errors}>;

    ${evaluate}(${infer}: InferCtxt<${lt}>): ${engine}<${errors}> {
        let ${result} = this.${attempt}(${infer});
        if (${result}.${has}()) {
            return ${result};
        }
        return this.${collect}(${infer});
    }`;
}

export function engineAPI(ctx:RecordIndex){
  const s=ctx.scope;
  need(s.prelude("ExactSizeIterator")&&s.prelude("IntoIterator")&&
    s.find(["Debug"])?.external==="core::fmt::Debug"&&s.macro(["thin_vec"])?.owner.id==="thin_vec","engine imports");
  const vec=s.find(["ThinVec"]);
  need(vec?.owner===thinVector(s,1)&&vec.kind==="struct"&&vec.name==="ThinVec","vector type");
  definition(s,"Ty","struct","rustc_middle::ty");
  definition(s,"DefId","struct","rustc_span::def_id");
  definition(s,"TyVid","struct","rustc_type_ir::ty_kind");
  need(s.find(["TyVid"])?.indexType,"type variable index");
  definition(s,"InferCtxt","struct","rustc_infer::infer");
  definition(s,"ObligationCause","struct","rustc_middle::traits");
  definition(s,"ty::ParamEnv","struct","rustc_middle::ty");
  requireTraitRef(s);
  const ob=find(s,"Obligation");
  const mod=definition(s,"PredicateObligation","type","rustc_infer::traits");
  definition(s,"PredicateObligations","type",mod.id);
  same(mod,"Obligation",ob);
  same(mod,"ObligationCause",find(s,"ObligationCause"));
  same(mod,"ThinVec",vec);
  signature(mod,"pub type PredicateObligation<'tcx>=Obligation<'tcx,ty::Predicate<'tcx>>;");
  signature(mod,"pub type PredicateObligations<'tcx>=ThinVec<PredicateObligation<'tcx>>;");
  const up=definition(s,"Upcast","trait","rustc_type_ir::upcast");
  need(ctx.recordExport?.(up,"Upcast","export function Upcast<I, T, U>("),"generic Upcast impl");
  const path=ctx.link(up),{inputs}=obligationConstructor(ctx,ob,"with_depth",path);
  ctx.provide(s,"api",`import type {Obligation} from "${ctx.relative(mod,"Obligation")}"
export type {Obligation}
export type {Upcast} from "${path}"
export type {ObligationCause,ty,usize} from "${inputs.replace(/^\.\/\//,"./")}"
export type {bool} from "@rc2ts/compat"

import type {debug_fmt} from "@rc2ts/collections"
export interface Debug<T>{fmt(self:T,f:debug_fmt.Formatter):debug_fmt.Result}
export type TyVid=number
export type DefId={readonly krate:number;readonly index:number}
export type Ty<C>=object&{readonly interner?:C}
export type Predicate<C>=object&{readonly interner?:C}
export type PredicateObligation<C>=Obligation<C,Predicate<C>>
export type PredicateObligations<C>=readonly PredicateObligation<C>[]
export interface TraitRef<C>{upcast(tcx:TyCtxt<C>):Predicate<C>}
export interface TyCtxt<C>{
    readonly TraitRef:{"new"(tcx:TyCtxt<C>,def_id:DefId,args:readonly Ty<C>[]):TraitRef<C>}
}
export interface InferCtxt<C>{readonly tcx:TyCtxt<C>}

export type ThinVec<E>=E[]
export type Slice<E>=E[]
export type IntoIter<E>=ArrayIterator<E>
export interface ExactSizeIterator<E>{len():number;collect():ThinVec<E>}
export const ThinVec={new<E>():ThinVec<E>{return []}}
export function thin_vec<E>(value:E):ThinVec<E>{return [value]}

// A data enum with unit variants and one-field payloads.
export type Tagged<T,V>={[K in keyof T]:K extends keyof V?{tag:T[K];value:V[K]}:{tag:T[K]}}[keyof T]
// Nullable storage for a two-variant enum with the data variant first.
export class Storage<T extends object>{
    constructor(public errors:T|null){}
    get tag():0|1{return this.errors===null?1:0}
}
`);
  return ctx.relative(s,"api");
}

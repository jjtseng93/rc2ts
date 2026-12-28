// Keep the undo ABI independent of the order in which the map owner and
// its consumer are translated. Only declarations cross this boundary.
import {inside,read} from "./choice-head";
import {definition,distinct} from "./expansion-bridge";
import {parts} from "./item-syntax";
import {signature} from "./lint-handler";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {need} from "./traversal-model";

export function cacheLayout(s:RecordScope){
  const items=s.source().items;
  const alias=items.get("UndoLog");
  need(alias,"cache undo alias");
  const header=read(alias.row.slice(alias.start),
    "type UndoLog<'tcx>=snapshot_map::UndoLog<@key<'tcx>,@entry<'tcx>>;");
  const key=typeName(header.key[0]),entry=typeName(header.entry[0]);
  const decl=items.get(entry);
  need(decl,"cache entry enum");
  const body=read(decl.row.slice(decl.start),"enum @entry<'tcx> @@variants",header);
  const rows=parts(inside(body.variants),true);
  const modes=rows.map(row=>{
    if(row.length!==1)read(row,"NormalizedTerm{ty:NormalizedTerm<'tcx>,complete:Option<EvaluationResult>,}");
    return typeName(row[0]);
  });
  distinct(modes);
  const payload=modes.indexOf("NormalizedTerm");
  need(payload!==-1&&rows[payload].length>1&&modes.length>1,"single completed payload");
  return {key,entry,modes,payload,units:modes.flatMap((_,i)=>i===payload?[]:[i])};
}

export function cacheTypes(s:RecordScope){
  const map=definition(s,"snapshot_map::UndoLog","enum","rustc_data_structures::snapshot_map");
  signature(map,"pub enum UndoLog<K,V>{Inserted(K),Overwrite(K,V),Purged,}");
  const layout=cacheLayout(s);
  signature(s,"pub struct "+layout.key+"<'tcx>{term:ty::AliasTerm<'tcx>,param_env:ty::ParamEnv<'tcx>,}");
  signature(s,"pub struct Normalized<'tcx,T>{pub value:T,pub obligations:PredicateObligations<'tcx>,}");
  signature(s,"pub type NormalizedTerm<'tcx>=Normalized<'tcx,ty::Term<'tcx>>;");
  const owner=definition(s,"ty::AliasTerm","type","rustc_middle::ty::predicate");
  signature(owner,"pub type AliasTerm<'tcx>=ir::AliasTerm<TyCtxt<'tcx>>;");
  const def=definition(s,"rustc_type_ir::AliasTerm","type","rustc_type_ir::ty::alias");
  signature(def,"pub type AliasTerm<I>=Alias<I,AliasTermKind<I>>;");
  signature(def,"pub struct Alias<I:Interner,K>{pub kind:K,pub args:I::GenericArgs,#[derive_where(skip(Debug))] #[type_visitable(ignore)] #[type_foldable(identity)] #[lift(identity)] pub(crate)_use_alias_new_instead:(),}");
  const variants=definition(s,"rustc_type_ir::AliasTermKind","enum","rustc_type_ir::term_kind");
  const d=variants.source().items.get("AliasTermKind")!;
  need(d.attrs.some(a=>a.includes("Eq")&&a.includes("PartialEq")&&a.includes("Copy")&&a.includes("Hash")),"term key traits");
  const cx=definition(s,"ty::TyCtxt","struct","rustc_middle::ty::context").child("impl_interner");
  const tags=parts(d.row.slice(d.row.indexOf("{")+1,-1),true).map(v=>{
    const fields=read(v,"@variant{def_id:I::@id}");
    signature(cx,"type "+typeName(fields.id[0])+"=DefId;");
    return JSON.stringify(typeName(fields.variant[0]));
  });
  const evals=definition(s,"EvaluationResult","enum","rustc_middle::traits::select");
  const values=evals.source().items.get("EvaluationResult")!.row;
  const labels=parts(values.slice(values.indexOf("{")+1,-1),true);
  need(labels.length&&labels.every(x=>x.length===1),"ordered evidence");
  return `export namespace traits {
    type DefId={readonly krate:number;readonly index:number};
    type AliasTerm<T>={
        readonly kind:{readonly tag:${tags.join("|")};readonly def_id:DefId};
        readonly args:Handle<"GenericArgs",T>;
        readonly _use_alias_new_instead:undefined;
    };
    type ParamEnv<T>={readonly caller_bounds:Handle<"Clauses",T>};
    type PredicateObligations<T>=import("@rc2ts/snapshot").PredicateObligations<Handle<"PredicateObligation",T>>;
    type Term<T>=Handle<"Term",T>;
    type NormalizedTerm<T>={value:Term<T>;obligations:PredicateObligations<T>};
    type Key<T>=import("@rc2ts/snapshot").InternedKey<AliasTerm<T>,ParamEnv<T>>;
    type Entry<T>=import("@rc2ts/snapshot").Unit<${layout.units.join("|")}>|
      import("@rc2ts/snapshot").Loaded<${layout.payload},NormalizedTerm<T>,Option<${labels.map((_,i)=>i).join("|")}>>;
    type UndoLog<T>={tag:"Inserted";key:Key<T>}|{tag:"Overwrite";key:Key<T>;old_value:Entry<T>}|{tag:"Purged"};
}`;
}

export function cacheSources(ctx:RecordIndex){
  const s=ctx.scope;
  const map=definition(s,"SnapshotMapRef","type","rustc_data_structures::snapshot_map");
  definition(s,"SnapshotMapStorage","type",map.id);
  const select=definition(s,"EvaluationResult","enum","rustc_middle::traits::select");
  const log=definition(s,"InferCtxtUndoLogs","struct","rustc_infer::infer::snapshot::undo_log");
  const mapped=ctx.load(map),values=ctx.load(select),actions=ctx.load(log);
  need(mapped?.includes("export function implMap<")&&mapped.includes("export function implFx<"),"translated snapshot map");
  need(values?.includes("export enum EvaluationResult")&&values.includes("must_apply_considering_regions("),"translated evidence");
  need(actions?.includes("ProjectionCache: From<traits.UndoLog<"),"translated log");
  need(s.find(["Rollback"])?.owner.registry==="ena-0.14.4"&&s.find(["Rollback"])?.owner.id==="ena::undo_log","rollback");
  for(const name of ["debug","info"])need(s.macro([name])?.owner.id==="tracing::macros","tracing "+name);
  need(s.macro(["TypeVisitable"])?.owner.id==="rustc_macros","visitable derive");
  const obligations=definition(s,"PredicateObligations","type","rustc_infer::traits");
  signature(obligations,"pub type PredicateObligations<'tcx>=ThinVec<PredicateObligation<'tcx>>;");
  need(obligations.find(["ThinVec"])?.owner.registry==="thin-vec-0.2.21","obligations container");
  definition(s,"ty::error::TypeError","type","rustc_middle::ty::error");
  const ty=definition(s,"ty::Term","struct","rustc_middle::ty");
  definition(s,"ty::ParamEnv","struct",ty.id);
  signature(ty,"pub struct ParamEnv<'tcx>{caller_bounds:Clauses<'tcx>,}");
  signature(ty,"pub type Clauses<'tcx>=&'tcx ListWithCachedTypeInfo<Clause<'tcx>>;");
  const cx=definition(s,"ty::TyCtxt","struct",ty.id+"::context").child("impl_interner");
  signature(cx,"type GenericArgs=ty::GenericArgs<'tcx>;");
  const args=definition(s,"ty::GenericArgs","struct",ty.id+"::generic_args");
  signature(args,"pub struct GenericArgs<'tcx>(&'tcx GenericArgsUnsized<'tcx>);");
  signature(args,"pub type GenericArgsUnsized<'tcx>=List<GenericArg<'tcx>>;");
  const list=definition(s,"ty::List","type",ty.id+"::list");
  signature(list,"pub type List<T>=RawList<(),T>;");
  signature(list,"pub type ListWithCachedTypeInfo<T>=RawList<TypeInfo,T>;");
  signature(list,"fn eq(&self,other:&RawList<H,T>)->bool{ptr::eq(self,other)}");
  const actionsPath=ctx.relative(log);
  const input=ctx.inputs(s,`import type { traits } from "${actionsPath.replace(/[^/]+$/,x=>"@"+x)}";
export type TypeError<T>={readonly rust_type:"TypeError";readonly value:T};
export type AliasTerm<T>=traits.AliasTerm<T>;
export type ParamEnv<T>=traits.ParamEnv<T>;
export type Term<T>=traits.Term<T>;
export type PredicateObligations<T>=traits.PredicateObligations<T>;
`);
  return {map:ctx.link(map,map.id.replaceAll("::","/")),select:ctx.link(select,select.id.replaceAll("::","/")),log:actionsPath,input};
}

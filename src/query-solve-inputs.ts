import {idMap} from "./default-maps";
import {sameBinding} from "./input-shapes";
import {variants} from "./record-fields";
import {signature} from "./lint-handler";
import {recordDeclarations,type RecordIndex} from "./record-index";
import {shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import type {Use} from "./use";

export function solveInputs(ctx:RecordIndex,imports:Use[],n:Capture){
  const {scope}=ctx;
  const parent=scope.parent?.(),terms=scope.find([n.builder])?.owner,input=scope.find([n.inputs])?.owner;
  need(parent&&terms&&input&&terms.parent?.()===parent&&input.parent?.()===parent&&terms!==input,"solver providers");
  const module=(id:string)=>"super::"+id.split("::").at(-1);
  const names=new Set(["rustc_data_structures::fx::FxHashSet","rustc_hir::def_id::DefIdMap","rustc_middle::ty","tracing::debug",
    module(input.id),module(terms.id),module(terms.id)+"::"+n.term]);
  for(const u of imports){
    const key=u.path.join("::");
    need(names.delete(key)&&u.glob===(u.path[0]==="super"),"solver import "+key);
    if(u.glob)continue;
    const b=scope.find(u.path);
    need(u.local===u.path.at(-1)&&(key==="tracing::debug"?scope.macro(u.path)?.owner===scope.macro([u.local])?.owner:
      b&&sameBinding(scope.find([u.local]),b)),"solver binding");
  }
  need(!names.size&&scope.primitive("usize")&&["Vec","vec","Some","Default"].every(k=>scope.prelude(k)),"solver prelude");
  const set=scope.find(["FxHashSet"]),pkg=set?.owner.packageTokens?.(),alias=pkg&&recordDeclarations(pkg).items.get("FxHashSet");
  need(set?.hashSet&&alias&&shape(alias.row.slice(alias.start),"type FxHashSet<@V> = HashSet<@V,FxBuildHasher>;"),"solver set");
  const map=scope.find(["DefIdMap"]);
  need(map?.owner.id==="rustc_span::def_id","solver ID map");
  idMap(map.owner,"DefId",map.name);
  const unord=map.owner.find(["rustc_data_structures","unord","UnordMap"])?.owner;
  signature(unord,"pub fn items(&self)->UnordItems<(&K,&V),impl Iterator<Item=(&K,&V)>>{UnordItems(self.inner.iter())}");
  const ts=ctx.load(terms),tree=terms.source().items.get(n.term);
  need(ts&&ts.includes("export interface "+n.builder+"<T extends TyCtxt = TyCtxt> {")&&
    ts.includes("export type "+n.ptr+" = "+n.term+";")&&ts.includes("export type "+n.index+" = usize;")&&
    ts.includes(n.lang+": Vec<{ id: LocalDefId, variances: Vec<ty."+n.param+"> }>")&&tree,"translated term provider");
  signature(terms,"pub(crate) struct "+n.builder+"<'a,'tcx>{pub "+n.tcx+":TyCtxt<'tcx>,pub arena:&'a DroplessArena,"+
    "pub "+n.lang+":Vec<(LocalDefId,Vec<ty::"+n.param+">)>,pub "+n.starts+":LocalDefIdMap<"+n.index+">,"+
    "pub "+n.terms+":Vec<"+n.ptr+"<'a>>,}");
  signature(terms,"pub(crate) enum "+n.term+"<'a>{"+n.constant+"(ty::"+n.param+"),"+n.branch+"("+n.ptr+"<'a>,"+n.ptr+"<'a>),"+n.leaf+"("+n.index+"),}");
  for(const key of [n.constant,n.branch,n.leaf]){
    const v=scope.variant([key]);
    need(v?.owner===terms&&v.name===n.term&&v.variant===key,"solver term variant");
  }
  need(scope.find([n.entry])?.owner===input&&input.find([n.builder])?.owner===terms&&input.find([n.term])?.owner===terms&&
    input.find([n.index])?.owner===terms&&scope.find([n.index])?.owner===terms&&scope.find([n.ptr])?.owner===terms,"term binding");
  signature(input,"pub(crate) struct "+n.inputs+"<'a,'tcx>{pub "+n.state+":"+n.builder+"<'a,'tcx>,");
  signature(input,"pub "+n.constraints+":Vec<"+n.entry+"<'a>>,}");
  signature(input,"pub(crate) struct "+n.entry+"<'a>{pub "+n.inferred+":"+n.index+",pub "+n.value+":&'a "+n.term+"<'a>,}");
  const variance=scope.find(["ty",n.param]),result=scope.find(["ty",n.result]),g=scope.find(["ty","Generics"]);
  need(variance?.owner.id==="rustc_type_ir"&&result?.owner.id==="rustc_middle::ty"&&g?.owner.id==="rustc_middle::ty::generics"&&
    sameBinding(terms.find(["ty",n.param]),variance)&&sameBinding(result.owner.find(["DefIdMap"]),map),"solver query types");
  signature(result.owner,"pub struct "+n.result+"<'tcx>{pub "+n.variances+":DefIdMap<&'tcx [ty::"+n.param+"]>,}");
  signature(g.owner,"pub parent:Option<DefId>,");
  signature(g.owner,"pub own_params:Vec<GenericParamDef>,");
  signature(g.owner,"pub index:u32,");
  signature(g.owner,"pub kind:GenericParamDefKind,");
  const kind=scope.variant(["ty","GenericParamDefKind",n.constKind]),fn=scope.variant(["ty",n.fnKind]);
  need(kind?.owner===g.owner&&kind.name==="GenericParamDefKind"&&fn?.name==="TyKind"&&fn.owner.id==="rustc_type_ir::ty_kind","solver cases");
  signature(scope.find(["rustc_middle","queries"])?.owner.child("queries"),"query type_of(key:DefId)->ty::EarlyBinder<'tcx,Ty<'tcx>>{");
  signature(variance.owner.child("binder"),"pub fn instantiate_identity(self)->Unnormalized<I,T>{");
  signature(variance.owner.child("unnormalized"),"pub fn skip_norm_wip(self)->T{");
  signature(terms.find(["DroplessArena"])?.owner,"pub fn alloc_slice<T: ::std::marker::Copy>(&self,value:&[T])->&mut [T]{");
  signature(terms.find(["TyCtxt"])?.owner,"pub arena:&'tcx WorkerLocal<Arena<'tcx>>,");
  signature(result.owner.child("sty"),"pub fn kind(self)->TyKind<'tcx>{");
  const params=g.owner.source().items.get(kind.name),def=fn.owner.source().items.get(fn.name);
  need(params&&def,"enum declarations");
  const paramKinds=variants(params.row.slice(params.row.indexOf("{")+1,-1));
  const tyKinds=variants(def.row.slice(def.row.indexOf("{")+1,-1));
  need(paramKinds.get(n.constKind)?.fields&&tyKinds.get(n.fnKind)?.tuple,"non-unit query cases");
  return {terms:ctx.relative(terms),variance,paramKinds:[...paramKinds.keys()],tyKinds:[...tyKinds.keys()]};
}

// Inputs supplied by the constraint builder and TyCtxt. Private fields of
// the builder are dropped by the Rust destructure; no builder logic lives here.
export function solveContract(n:Capture,{terms,paramKinds,tyKinds}:ReturnType<typeof solveInputs>,writer:string){
  return [
    'import type { '+n.builder+', '+n.term+', '+n.index+' } from "'+terms+'";',
    'import type { TyCtxt as Input, LocalDefId } from "'+terms.replace(/\/([^/]+)$/,"/@$1")+'";',
    'import type { DefId } from "@rc2ts/collections";',
    'import type { '+n.param+' } from "'+writer+'";',
    'export interface '+n.entry+' { '+n.inferred+': '+n.index+'; '+n.value+': '+n.term+' }',
    'export interface '+n.inputs+' { '+n.state+': '+n.builder+'<TyCtxt>; '+n.constraints+': '+n.entry+'[] }',
    'export interface Generics {',
    '    readonly parent: DefId|null;',
    '    readonly own_params: readonly { index: number; kind: '+paramKinds.map(k=>JSON.stringify(k)).join(" | ") +' }[];',
    '    count(): number;',
    '}',
    'export interface TyCtxt extends Input {',
    '    readonly arena: { alloc_slice(values: readonly '+n.param+'[]): '+n.param+'[] };',
    '    generics_of(id: LocalDefId | DefId): Generics;',
    '    type_of(id: LocalDefId): { instantiate_identity(): { skip_norm_wip(): { kind(): { tag: '+tyKinds.map(k=>JSON.stringify(k)).join(" | ") +' } } } };',
    '}','',
  ].join("\n");
}

import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import {find,inputMethod,same} from "./query-contract";
import type {RecordIndex} from "./record-index";
import {project,temporaryDeclaration} from "./temp-projections";
import {need} from "./traversal-model";

export function guardInputs(ctx:RecordIndex){
  const s=ctx.scope,b=definition(s,"Builder","struct","rustc_mir_build::builder");
  const mir=definition(s,"LocalDecl","struct","rustc_middle::mir");
  const syntax=definition(s,"Place","struct","rustc_middle::mir::syntax");
  const matches=definition(s,"Candidate","struct",b.id+"::matches");
  const asp=definition(s,"PlaceBase","enum",b.id+"::expr::as_place");
  const ty=definition(s,"Ty","struct","rustc_middle::ty"),sty=ty.child("sty");
  const fx=definition(s,"FxIndexMap","type","rustc_data_structures::fx");
  signature(fx,"pub type FxIndexMap<K,V>=indexmap::IndexMap<K,V,FxBuildHasher>;");
  const cfg=b.child("cfg"),stmt=mir.child("statement");
  need(cfg&&ctx.load(cfg)?.includes("export class CFG<")&&stmt&&sty,"guard dependencies");
  same(b,"TyCtxt",find(ty,"TyCtxt"));
  same(mir,"Span",find(s,"Span"));
  for(const name of ["TerminatorKind","Mutability","LocalInfo","BorrowKind","MutBorrowKind","FakeBorrowKind","Local","ProjectionElem","ClearCrossCrate"])
    same(s,name,find(mir,name));
  signature(cfg,"pub(crate)fn goto(");
  signature(cfg,"pub(crate)fn terminate(");
  signature(syntax,"FalseEdge{real_target:BasicBlock,imaginary_target:BasicBlock,},");
  signature(b,"local_decls:IndexVec<Local,LocalDecl<'tcx>>,");
  signature(syntax,"pub enum FakeBorrowKind{Shallow,Deep,}");
  signature(syntax,"pub enum MutBorrowKind{Default,TwoPhaseBorrow,ClosureCapture,}");
  signature(syntax,"Mut{kind:MutBorrowKind},");
  signature(syntax,"pub enum BorrowKind{Shared,");
  signature(asp,"enum PlaceBase{Local(Local),Upvar{");
  for(const name of ["Binding","FlatPat","MatchPairTree","MatchPairKind","PatConstKind","TestableCase"])
    same(s,name,find(matches,name));
  signature(matches,"enum SubpatternBindings<'tcx>{One(Binding<'tcx>),FromOrPattern,}");
  signature(matches,"bindings:Vec<SubpatternBindings<'tcx>>,");
  signature(matches,"struct Binding<'tcx>{span:Span,source:Place<'tcx>,");
  signature(matches,"struct MatchPairTree<'tcx>{kind:MatchPairKind<'tcx>,pattern_span:Span,}");
  signature(matches,"struct Candidate<'tcx>{match_pairs:Vec<MatchPairTree<'tcx>>,subcandidates:Vec<Candidate<'tcx>>,has_guard:bool,extra_data:PatternExtraData<'tcx>,");
  signature(matches,"struct FlatPat<'tcx>{match_pairs:Vec<MatchPairTree<'tcx>>,extra_data:PatternExtraData<'tcx>,}");
  signature(matches,`enum MatchPairKind<'tcx>{
    Or{or_subpats:Box<[FlatPat<'tcx>]>,},
    Testable{place:Place<'tcx>,testable_case:TestableCase<'tcx>,subpairs:Vec<MatchPairTree<'tcx>>,},
  }`);
  signature(matches,"Constant{value:ty::Value<'tcx>,kind:PatConstKind},");
  signature(matches,"Deref{temp:Place<'tcx>,mutability:Mutability},");
  const kind=project(ctx,matches,"patKind",["enum PatConstKind{Bool,IntOrChar,Float,String,Aggregate,Other,}"],
    "export enum PatConstKind { Bool, IntOrChar, Float, String, Aggregate, Other, }\n");
  const list=definition(syntax,"List","type","rustc_middle::ty::list");
  signature(syntax,"pub struct Place<'tcx>{pub local:Local,pub projection:&'tcx List<PlaceElem<'tcx>>,}");
  signature(syntax,"pub enum ProjectionElem<V,T>{Deref,");
  signature(list,"pub type List<T>=RawList<(),T>;");
  signature(list,"fn eq(&self,other:&RawList<H,T>)->bool{ptr::eq(self,other)}");
  inputMethod(ctx,stmt,"impl<'tcx> Place<'tcx>","fn ty<D:?Sized>(&self,local_decls:&D,tcx:TyCtxt<'tcx>)->PlaceTy<'tcx> where D:HasLocalDecls<'tcx>,");
  signature(stmt,"pub fn as_ref(&self)->PlaceRef<'tcx>{PlaceRef{local:self.local,projection:self.projection}}");
  signature(stmt,"pub fn iter_projections(self,)->impl Iterator<Item=(PlaceRef<'tcx>,PlaceElem<'tcx>)>+DoubleEndedIterator{");
  signature(stmt,"pub fn to_place(&self,tcx:TyCtxt<'tcx>)->Place<'tcx>{Place{local:self.local,projection:tcx.mk_place_elems(self.projection)}}");
  const {mirPath,temp}=temporaryDeclaration(ctx,mir);
  const mu=ctx.typeImport(s,["Mutability"]);
  same(sty,"hir::Mutability",find(s,"Mutability"));
  same(sty,"ty::Mutability",find(s,"Mutability"));
  same(sty,"Ty",find(s,"Ty"));
  const tcx=find(sty,"TyCtxt").owner;
  signature(tcx,"pub(super) fn intern_ref(&self,region:Region<'tcx>,pointee:Ty<'tcx>,mutability:hir::Mutability,)->Ty<'tcx>");
  const inputs=ctx.provide(sty,"ref",`import {Mutability} from "${mu}";
export * as ty from "${mu}";
export * as hir from "${mu}";
export type Region<T>=T;
export interface TyCtxt<T>{
  lifetimes:{re_erased:T};
  interners:{intern_ref(r:T,pointee:string,mutbl:Mutability):string};
}
`);
  const ctor=project(ctx,sty,"immRef",[["impl<'tcx> Ty<'tcx>",
    "pub fn new_ref(tcx:TyCtxt<'tcx>,r:Region<'tcx>,ty:Ty<'tcx>,mutbl:ty::Mutability,)->Ty<'tcx>{tcx.interners.intern_ref(r,ty,mutbl)}",
    "pub fn new_imm_ref(tcx:TyCtxt<'tcx>,r:Region<'tcx>,ty:Ty<'tcx>)->Ty<'tcx>{Ty::new_ref(tcx,r,ty,hir::Mutability::Not)}"
  ]],`import {TyCtxt,Region,ty,hir} from "./sty.ref";
export type Ty<tcx>=string;
export const Ty={
    new_ref<tcx>(tcx:TyCtxt<tcx>,r:Region<tcx>,ty:Ty<tcx>,mutbl:ty.Mutability):Ty<tcx>{
        return tcx.interners.intern_ref(r,ty,mutbl)
    },
    new_imm_ref<tcx>(tcx:TyCtxt<tcx>,r:Region<tcx>,ty:Ty<tcx>):Ty<tcx>{
        return Ty.new_ref(tcx,r,ty,hir.Mutability.Not)
    }
};
`);
  ctx.provide(s,"api",`import {CFG} from "${ctx.link(cfg)}";
export {TerminatorKind} from "${ctx.relative(cfg,"api")}";
export {CFG};
export {Box} from "@rc2ts/compat";
import {TempLocals as IndexVec,type SourceInfo} from "@rc2ts/mir";
import type {TyCtxt} from "${inputs}";
import {LocalDecl} from "${mirPath}";
export {IndexVec,LocalDecl,type SourceInfo,type TyCtxt};
export {ClearCrossCrate,LocalInfo} from "${temp}";
export {Ty} from "${ctor}";
export {Mutability} from "${mu}";
export {FakeBorrowKind} from "${ctx.typeImport(s,["FakeBorrowKind"])}";
import {MutBorrowKind} from "${ctx.typeImport(s,["MutBorrowKind"])}";
export {MutBorrowKind};
import {PatConstKind} from "${kind}";
export {PatConstKind};
export type Vec<T>=T[];
export type BasicBlock=number;
export type Local=number;
export type Span=SourceInfo["span"];
export type BorrowKind={tag:"Mut",kind:MutBorrowKind}|{tag:"Shared"};
export type PlaceBase={tag:"Local",data:number}|{tag:"Upvar"};
export const PlaceBase=class<const Tag extends PlaceBase["tag"],T>{constructor(readonly tag:Tag,readonly data:T){}};
type Decls<T>=IndexVec<Local,LocalDecl<T>>;
export class Frame<T>{
  constructor(readonly tcx:TyCtxt<T>,readonly cfg:CFG<T>,readonly local_decls:Decls<T>){}
}
export interface Projected<T>{
  place_ref:{to_place(tcx:TyCtxt<T>):Place<T>};
  elem:{tag:string};
}
export interface Place<T>{
  local:Local;
  projection:readonly unknown[];
  ty(decls:Decls<T>,tcx:TyCtxt<T>):{ty:string};
  as_ref():{iter_projections():{rev():readonly Projected<T>[]}};
}
export class Binding<T>{constructor(readonly source:Place<T>){}}
type Bindings<T>={tag:"One",data:Binding<T>}|{tag:"FromOrPattern"};
export const SubpatternBindings=class<const Tag extends Bindings<unknown>["tag"],T>{constructor(readonly tag:Tag,readonly data:T){}};
export interface FlatPat<T>{match_pairs:MatchPairTree<T>[];extra_data:{bindings:Bindings<T>[]}}
export interface Candidate<T> extends FlatPat<T>{has_guard:boolean}
export type TestableCase={tag:"Constant",kind:PatConstKind}|{tag:"Deref"|"Variant"|"Range"|"Slice"|"Never"};
export const TestableCase=class<const Tag extends TestableCase["tag"],K>{constructor(readonly tag:Tag,readonly kind:K){}};
export type MatchPairKind<T>={tag:"Or",place?:undefined,testable_case?:undefined,subpairs?:undefined,or_subpats:FlatPat<T>[]}
  |{tag:"Testable",or_subpats?:undefined,place:Place<T>,testable_case:TestableCase,subpairs:MatchPairTree<T>[]};
export interface MatchPairTree<T>{kind:MatchPairKind<T>}
// RawList equality is pointer identity. Both inputs and prefix lookups
// must use the same interner. Replacing a value keeps its original key.
type ProjectedKey={local:number,projection:readonly unknown[]};
class Found<V>{
  constructor(private value:V|undefined){}
  is_some_and(f:(value:V)=>boolean){return this.value!==undefined&&f(this.value);}
  is_some(){return this.value!==undefined;}
}
class Entry<K,V>{constructor(readonly key:K,public value:V){}}
export class FxIndexMap<K extends ProjectedKey,V extends number>{
  private readonly table=new Map<readonly unknown[],Map<number,Entry<K,V>>>();
  private readonly order:Entry<K,V>[]=[];
  static default<K extends ProjectedKey,V extends number>(){return new FxIndexMap<K,V>();}
  get(key:K){return new Found(this.table.get(key.projection)?.get(key.local)?.value);}
  insert(key:K,value:V){
    let locals=this.table.get(key.projection);
    if(!locals){locals=new Map();this.table.set(key.projection,locals);}
    const old=locals.get(key.local);
    if(old){const previous=old.value;old.value=value;return previous;}
    const row=new Entry(key,value);
    this.order.push(row);
    locals.set(key.local,row);
    return null;
  }
  iter():readonly Entry<K,V>[]{return this.order;}
}
`);
  return ctx.relative(s,"api");
}

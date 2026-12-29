// The owning MIR context supplies interned types and monomorphization.
// IndexVec and printing use the same checked indices and lexical flags
// as the other generated callers, including nested print guards.
import {indexedVector} from "./collection-types";
import {sameBinding} from "./input-shapes";
import {signature} from "./lint-handler";
import {find,same} from "./query-contract";
import {decl} from "./receiver-types";
import type {RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {threadFlags} from "./thread-flags";
import {need} from "./traversal-model";
import type {Use} from "./use";

function indexInputs(ctx:RecordIndex){
  const s=ctx.scope,vec=find(s,"IndexVec"),slice=find(vec.owner,"IndexSlice");
  for(const item of ["Index","IndexMut"]){
    const b=s.find([item]);
    need(b?.kind==="trait"&&b.external==="core::ops::index::"+item,"standard indexing trait");
  }
  need(indexedVector(vec)&&s.prelude("Vec")&&s.prelude("Clone"),"missing indexed storage");
  signature(vec.owner,"pub const fn from_raw(raw:Vec<T>)->Self{IndexVec{raw,_marker:PhantomData}}");
  signature(vec.owner,"impl<I:Idx,T> Default for IndexVec<I,T>{#[inline] fn default()->Self{IndexVec::new()}}");
  signature(vec.owner,"pub const fn new()->Self{IndexVec::from_raw(Vec::new())}");
  signature(vec.owner,"impl<I:Idx,T> Deref for IndexVec<I,T>{type Target=IndexSlice<I,T>;");
  signature(vec.owner,"impl<I:Idx,T> DerefMut for IndexVec<I,T>{#[inline] fn deref_mut(&mut self)->&mut Self::Target{self.as_mut_slice()}}");
  signature(slice.owner,"pub const fn is_empty(&self)->bool{self.raw.is_empty()}");
  signature(slice.owner,`pub fn iter_enumerated(&self)->impl DoubleEndedIterator<Item=(I,&T)>+ExactSizeIterator{
    let _=I::new(self.len());self.raw.iter().enumerate().map(|(n,t)|(I::new(n),t))
  }`);
  signature(slice.owner,`pub fn indices(&self,)->impl DoubleEndedIterator<Item=I>+ExactSizeIterator+Clone+'static{
    let _=I::new(self.len());(0..self.len()).map(|n|I::new(n))
  }`);
  return vec;
}

export function localInputs(ctx:RecordIndex,uses:Use[],name:string,slot:string){
  const s=ctx.scope,owner=find(s,"FunctionCx").owner;
  const expected=new Set(["Index","IndexMut","IndexVec","mir","with_no_trimmed_paths","bug","debug","warn",
    "FunctionCx","LocalRef","OperandRef","BuilderMethods"]);
  for(const u of uses){
    const original=s.find(u.path);
    need(original&&expected.delete(u.local)&&sameBinding(s.find([u.local]),original),"unverified local input "+u.local);
  }
  need(!expected.size&&s.parent?.()===owner,"incomplete context inputs");
  const module=s.id.slice(owner.id.length+2);
  same(owner,module+"::"+name,find(s,name));
  const local=find(s,"mir::Local"),mir=local.owner,ty=find(mir,"Ty"),vec=indexInputs(ctx);
  same(owner,"mir::Local",local);
  same(mir,"IndexVec",vec);
  need(local.indexType&&local.indexMax,"missing index bounds");
  signature(mir,"pub local_decls:IndexVec<Local,LocalDecl<'tcx>>,");
  signature(mir,"pub ty:Ty<'tcx>,");
  const t=decl(ty);
  need(shape(t.row.slice(t.start),"struct Ty<'tcx>(Interned<'tcx,WithCachedTypeInfo<TyKind<'tcx>>>);"),"interned type identity");
  const op=find(s,"OperandRef"),place=find(owner,"PlaceRef"),layout=find(owner,"TyAndLayout");
  same(owner,"LocalRef",find(s,"LocalRef"));same(owner,"OperandRef",op);
  same(owner,"BuilderMethods",find(s,"BuilderMethods"));
  same(op.owner,"TyAndLayout",layout);same(place.owner,"TyAndLayout",layout);
  same(layout.owner,"Ty",ty);
  signature(layout.owner,"pub type TyAndLayout<'tcx>=rustc_abi::TyAndLayout<'tcx,Ty<'tcx>>;");
  signature(find(layout.owner,"rustc_abi::TyAndLayout").owner,"pub struct TyAndLayout<'a,Ty>{pub ty:Ty,pub layout:Layout<'a>,}");
  signature(owner,`enum LocalRef<'tcx,V>{
    Place(PlaceRef<'tcx,V>),UnsizedPlace(PlaceRef<'tcx,V>),Operand(OperandRef<'tcx,V>),PendingOperand,
  }`);
  signature(op.owner,`pub struct OperandRef<'tcx,V>{
    pub val:OperandValue<V>,pub layout:TyAndLayout<'tcx>,pub move_annotation:Option<ty::Instance<'tcx>>,
  }`);
  signature(place.owner,"pub struct PlaceRef<'tcx,V>{pub val:PlaceValue<V>,pub layout:TyAndLayout<'tcx>,}");
  signature(owner,"pub struct FunctionCx<'a,'tcx,Bx:BuilderMethods<'a,'tcx>>{");
  signature(owner,"mir:&'tcx mir::Body<'tcx>,");
  signature(owner,slot+":"+module+"::"+name+"<'tcx,Bx::Value>,");
  signature(owner,"pub fn monomorphize<T>(&self,value:T)->T where T:Copy+TypeFoldable<TyCtxt<'tcx>>,{");
  signature(find(s,"BuilderMethods").owner,"type CodegenCx:CodegenMethods<'tcx,Value=Self::Value,");
  signature(find(s,"crate::traits::BackendTypes").owner,"type Value:CodegenObject+PartialEq;");
  const f="with_no_trimmed_paths",flag=s.macro([f]),print=flag?.owner.parent?.();
  need(flag?.name===f&&print&&flag.owner===find(s,f).owner,"unresolved path formatting");
  const guard=ctx.provide(flag.owner,"thread_flags",threadFlags(flag.owner,f,"@rc2ts/compat").ts);
  const flags=ctx.provide(print,"flags",`import {${f} as flag} from "${guard}";
export function ${f}<A,B,R>(f:(a:A,b:B)=>R,a:A,b:B){
    const guard=flag.new();
    try{return f(a,b);}finally{guard.drop();}
}
`);
  const data=ctx.typeImport(s,["mir","Local"],true);
  const types=ctx.typeImport(s,["rustc_middle","ty","Ty"],true);
  const instance=ctx.typeImport(s,["rustc_middle","ty","Instance"],true);
  const places=ctx.typeImport(place.owner,["PlaceValue"],true);
  const values=ctx.typeImport(op.owner,["OperandValue"],true);
  ctx.provide(s,"api",`import type {${name}} from "${ctx.relative(s)}";
import type {Local as LocalIndex} from "${data}";
import type {Ty} from "${types}";
import type {Instance} from "${instance}";
import type {OperandValue} from "${values}";
import type {PlaceValue} from "${places}";
import {RowSlots,newtype_index} from "@rc2ts/collections";
export {bug,assert} from "@rc2ts/compat";
export interface Index<K>{readonly Output:unknown;index(index:K):this["Output"]}
export type Vec<V>=V[];
export interface Clone {clone():Clone}
export interface DoubleEndedIterator<K> extends Iterable<K>{
    next():K|null;
    next_back():K|null;
    clone():DoubleEndedIterator<K>;
}
export type IndexVec<K extends number,V>=RowSlots<K,V>;
export type Local=LocalIndex;
export const Local=newtype_index<Local>(${local.indexMax});
export const IndexVec={
    default<V>(){return new RowSlots<Local,V>(Local,[]);},
    from_raw<V>(values:V[]){return new RowSlots(Local,values);}
};
interface TyAndLayout<T>{ty:Ty<T>}
export interface OperandRef<T,V>{
    val:OperandValue<V>;
    layout:TyAndLayout<T>;
    move_annotation:Instance<T>|null;
}
export interface PlaceRef<T,V>{val:PlaceValue<V>;layout:TyAndLayout<T>}
enum Tag {Place,UnsizedPlace,Operand,PendingOperand}
export type LocalRef<T,V>=
    | {tag:Tag.Place|Tag.UnsizedPlace;place:PlaceRef<T,V>;op:null}
    | {tag:Tag.Operand;op:OperandRef<T,V>;place:null}
    | {tag:Tag.PendingOperand;op:null;place:null};
export const LocalRef={
    Place:Tag.Place,UnsizedPlace:Tag.UnsizedPlace,Operand:Tag.Operand,PendingOperand:Tag.PendingOperand,
    operand<T,V>(op:OperandRef<T,V>):LocalRef<T,V>{return {tag:Tag.Operand,op,place:null};}
} as const;
export interface BuilderMethods<A,T>{readonly Value:unknown}
export class FunctionCx<A,T,B extends BuilderMethods<A,T>>{
    constructor(public ${slot}:${name}<T,B["Value"]>,
        readonly mir:{local_decls:(key:Local)=>{ty:Ty<T>}},
        readonly monomorphize:(ty:Ty<T>)=>Ty<T>){}
}
`);
  return {data,flags,api:ctx.relative(s,"api")};
}

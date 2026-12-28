// A read-only view preserves the provider's iteration order. HashMap and
// HashSet have no promised order. Their supplied hasher is itself visited.
import {indexedVector} from "./collection-types";
import {sameBinding} from "./input-shapes";
import {signature} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import type {Use} from "./use";

export function visitInputs(ctx:RecordIndex,uses:Use[],containers:Set<string>){
  const {scope}=ctx;
  const expected=new Map([["Arc","alloc::rcs::arc"],["Idx","rustc_index::idx"],["IndexVec","rustc_index::vec"],
    ["ThinVec","thin_vec"],["SmallVec","smallvec"],["Interner","rustc_type_ir::interner"]]);
  const imports:string[]=[];
  for(const u of uses){
    const s=u.local,b=scope.find(u.path);
    need(b&&b.name===s&&sameBinding(scope.find([s]),b)&&!u.glob&&!u.selfImport&&expected.get(s)===b.owner.id&&
      b.kind===(s==="Idx"||s==="Interner"?"trait":"struct"),"external receiver "+s);
    expected.delete(s);imports.push(s);
    if(s==="SmallVec"||s==="ThinVec")need(b.owner.registry,"locked vector implementation");
    if(s==="IndexVec"){
      const slice=b.owner.find(["IndexSlice"]),idx=b.owner.find(["Idx"]);
      need(indexedVector(b)&&slice?.kind==="struct"&&slice.owner.id==="rustc_index::slice"&&
        idx&&sameBinding(scope.find(["Idx"]),idx),"indexed storage");
      signature(b.owner,"impl<I:Idx,T>Deref for IndexVec<I,T>{type Target=IndexSlice<I,T>;#[inline]fn deref(&self)->&Self::Target{self.as_slice()}}");
      signature(b.owner,"pub fn as_slice(&self)->&IndexSlice<I,T>{IndexSlice::from_raw(&self.raw)}");
      signature(slice.owner,"pub fn iter(&self)->slice::Iter<'_,T>{self.raw.iter()}");
    }
  }
  need(expected.size===0&&scope.primitive("usize")&&["Sized","Box","Vec","Option","None","Some","Result","Ok","Err"]
    .every(id=>scope.prelude(id)),"complete visitor imports");
  const paths=[
    ["std::hash::BuildHasherDefault","core::hash"],["std::marker::PhantomData","core::marker"],
    ["std::collections::HashMap","std::collections::hash::map"],["std::collections::HashSet","std::collections::hash::set"],
    ["indexmap::IndexMap","indexmap::map"],["indexmap::IndexSet","indexmap::set"],["crate::FnSigKind","rustc_type_ir::ty_kind"]
  ];
  for(const [path,origin] of paths){
    const p=path.split("::"),k=p.at(-1)!;
    if(!containers.has(k))continue;
    const b=scope.find(p);
    need(b?.kind==="struct"&&b.name===k&&b.owner.id===origin,"verified container "+k);
    if(p[0]==="indexmap")need(b.owner.registry,"resolved collection package");
    if(p[0]==="crate"){
      const interner=b.owner.find(["Interner"]);
      need(interner&&sameBinding(scope.find(["Interner"]),interner),"opaque signature interner");
      signature(b.owner,"pub struct FnSigKind<I:Interner>{");
    }
  }
  const spec=ctx.inputs(scope,`export type { Result, Option } from "@rc2ts/host";
export type Arc<T> = T;
export type Box<T> = T;
export type Vec<T> = readonly T[];
export type ThinVec<T> = readonly T[];
export type Slice<T> = readonly T[];
export type ArrayOf<T,N extends number> = readonly T[] & {readonly length:N};
export type SmallVec<T,N extends number> = readonly T[] & {readonly inline_capacity?:N};
export type Idx = number;
export type IndexVec<Ix extends Idx,T> = readonly T[] & {readonly index?:Ix};
declare const rust:unique symbol;
export type Interner = {readonly [rust]:"Interner"};
export namespace std {
    namespace marker { type PhantomData<T> = {readonly [rust]:["PhantomData",T]} }
    namespace hash { type BuildHasherDefault<S> = {readonly [rust]:["BuildHasherDefault",S]} }
    namespace collections {
        interface HashMap<K,V,S> {entries():readonly [K,V][];hasher():S}
        interface HashSet<T,S> {values():readonly T[];hasher():S}
    }
}
export namespace indexmap {
    interface IndexMap<K,V,S> {entries():readonly [K,V][];hasher():S}
    interface IndexSet<T,S> {values():readonly T[];hasher():S}
}
export namespace crate { type FnSigKind<I extends Interner> = {readonly [rust]:["FnSigKind",I]} }
`);
  return "import type { "+[...imports,"Option","Result","Box","Vec","Slice","ArrayOf","std","indexmap","crate"].join(", ")+
    " } from "+JSON.stringify(spec)+";";
}

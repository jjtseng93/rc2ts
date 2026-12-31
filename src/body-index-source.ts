// A numeric slot is valid only when Index, Deref and IntoSliceIdx in the
// resolved crate all forward to the raw storage without a remapping.
import {ensure} from "./body-inputs";
import {sameBinding} from "./input-shapes";
import {declaration,type RecordBinding,type RecordScope} from "./record-index";
import {itemEnd,rustTokens} from "./rust";
import type {Row} from "./item-syntax";

const matches=(t:Row,source:string)=>t.join(" ")===rustTokens(source).join(" ");
const starts=(t:Row,source:string)=>rustTokens(source).every((x,i)=>x===t[i]);
function implementation(s:RecordScope,definition:string){
  ensure(s.source().implementations.some(d=>matches(d.row,definition)),"unsupported index implementation "+definition);
}
function inherent(b:RecordBinding){
  const header="impl<I:Idx,T> "+b.name+"<I,T>{";
  const methods=new Map<string,Row>();
  for(const d of b.owner.source().implementations)if(starts(d.row,header)){
    for(let i=rustTokens(header).length;i<d.row.length-1;){
      const end=itemEnd(d.row,i);
      ensure(end>i&&end<d.row.length,"invalid method on "+b.name);
      const item=declaration(d.row.slice(i,end));
      const at=item.start+Number(item.row[item.start]==="const");
      if(item.vis==="pub"&&item.row[at]==="fn"){
        const name=item.row[at+1];
        ensure(!methods.has(name),"duplicate index method "+name);
        methods.set(name,item.row.slice(item.start));
      }
      i=end;
    }
  }
  return methods;
}
function member(methods:Map<string,Row>,definition:string){
  const row=rustTokens(definition),name=row[row.indexOf("fn")+1];
  ensure(matches(methods.get(name)??[],definition),"unverified index method "+name);
}
function standard(s:RecordScope,path:string){
  const b=s.find([path.split("::").at(-1)!]);
  ensure(b?.external==="core::"+path,"unverified standard path "+path);
}
function record(b:RecordBinding,storage:string,trait:RecordBinding){
  const s=b.owner,d=s.source().items.get(b.name);
  ensure(d?.vis==="pub"&&d.attrs.some(a=>matches(a,"repr(transparent)"))&&
    matches(d.row.slice(d.start),"struct "+b.name+"<I:Idx,T>{"+storage+"}")&&
    sameBinding(s.find(["Idx"]),trait),"unverified storage "+b.name);
  standard(s,"marker::PhantomData");
}
export function indexKind(b:RecordBinding){
  if(b.kind==="trait"&&b.owner.id==="rustc_index::idx"&&b.name==="Idx")return "Idx";
  if(b.kind==="struct"){
    if(b.owner.id==="rustc_index::vec"&&b.name==="IndexVec")return "IndexVec";
    if(b.owner.id==="rustc_index::slice"&&b.name==="IndexSlice")return "IndexSlice";
  }
}
function checkIndex(root:RecordScope){
  const trait=root.find(["Idx"]),slice=root.find(["IndexSlice"]),vec=root.find(["IndexVec"]);
  ensure(trait&&slice&&vec&&indexKind(trait)==="Idx"&&indexKind(slice)==="IndexSlice"&&
    indexKind(vec)==="IndexVec","unresolved rustc_index types");
  const idx=trait.owner,s=slice.owner,v=vec.owner;
  const bounds=idx.source().items.get("Idx");
  ensure(bounds?.vis==="pub"&&starts(bounds.row.slice(bounds.start),`trait Idx: Copy+'static+Eq+PartialEq+Debug+Hash{
    fn new(idx:usize)->Self; fn index(self)->usize;`)&&idx.primitive("usize")&&idx.primitive("u32"),
    "unsupported Idx contract");
  implementation(idx,`impl Idx for usize{#[inline]fn new(idx:usize)->Self{idx}
    #[inline]fn index(self)->usize{self}}`);
  implementation(idx,`impl Idx for u32{#[inline]fn new(idx:usize)->Self{assert!(idx<=u32::MAX as usize);idx as u32}
    #[inline]fn index(self)->usize{self as usize}}`);
  implementation(idx,`impl<I:Idx,T> IntoSliceIdx<I,[T]> for I{type Output=usize;
    #[inline]fn into_slice_idx(self)->Self::Output{self.index()}}`);
  const into=idx.find(["IntoSliceIdx"]);
  ensure(into?.kind==="trait"&&sameBinding(s.find(["IntoSliceIdx"]),into)&&
    sameBinding(v.find(["IndexSlice"]),slice)&&v.prelude("Vec")&&!v.find(["Vec"]),
    "unverified index forwarding");
  record(slice,"_marker:PhantomData<fn(&I)>,pub raw:[T],",trait);
  record(vec,"pub raw:Vec<T>,_marker:PhantomData<fn(&I)>,",trait);
  standard(s,"ops::index::Index");standard(s,"ops::index::IndexMut");standard(s,"slice::index::SliceIndex");
  standard(v,"ops::deref::Deref");standard(v,"ops::deref::DerefMut");
  implementation(s,`impl<I:Idx,T,R:IntoSliceIdx<I,[T]>> Index<R> for IndexSlice<I,T>{
    type Output=<R::Output as SliceIndex<[T]>>::Output;
    #[inline]fn index(&self,index:R)->&Self::Output{&self.raw[index.into_slice_idx()]}}`);
  implementation(s,`impl<I:Idx,T,R:IntoSliceIdx<I,[T]>> IndexMut<R> for IndexSlice<I,T>{
    #[inline]fn index_mut(&mut self,index:R)->&mut Self::Output{&mut self.raw[index.into_slice_idx()]}}`);
  implementation(v,`impl<I:Idx,T>Deref for IndexVec<I,T>{type Target=IndexSlice<I,T>;
    #[inline]fn deref(&self)->&Self::Target{self.as_slice()}}`);
  implementation(v,`impl<I:Idx,T>DerefMut for IndexVec<I,T>{
    #[inline]fn deref_mut(&mut self)->&mut Self::Target{self.as_mut_slice()}}`);
  const ss=inherent(slice),vv=inherent(vec);
  member(ss,`const fn from_raw(raw:&[T])->&Self{let ptr:*const[T]=raw;unsafe{&*(ptr as *const Self)}}`);
  member(ss,`fn from_raw_mut(raw:&mut[T])->&mut Self{let ptr:*mut[T]=raw;unsafe{&mut *(ptr as *mut Self)}}`);
  member(vv,`fn as_slice(&self)->&IndexSlice<I,T>{IndexSlice::from_raw(&self.raw)}`);
  member(vv,`fn as_mut_slice(&mut self)->&mut IndexSlice<I,T>{IndexSlice::from_raw_mut(&mut self.raw)}`);
  member(ss,`const fn len(&self)->usize{self.raw.len()}`);
  member(ss,`const fn is_empty(&self)->bool{self.raw.is_empty()}`);
  member(ss,`fn next_index(&self)->I{I::new(self.len())}`);
  member(ss,`fn iter(&self)->slice::Iter<'_,T>{self.raw.iter()}`);
  member(ss,`fn iter_mut(&mut self)->slice::IterMut<'_,T>{self.raw.iter_mut()}`);
  member(ss,`fn get<R:IntoSliceIdx<I,[T]>>(&self,index:R,)->Option<&<R::Output as SliceIndex<[T]>>::Output>{
    self.raw.get(index.into_slice_idx())}`);
  member(vv,`const fn new()->Self{IndexVec::from_raw(Vec::new())}`);
  member(vv,`const fn from_raw(raw:Vec<T>)->Self{IndexVec{raw,_marker:PhantomData}}`);
  member(vv,`fn push(&mut self,d:T)->I{let idx=self.next_index();self.raw.push(d);idx}`);
  return {trait,slice,vec};
}

export function verifiedIndexIterator(b:RecordBinding,name:"indices"|"iter_enumerated"){
  const {slice,vec}=verifiedIndex(b),methods=inherent(slice);
  ensure(!sameBinding(b,vec)||!inherent(vec).has(name),"shadowed index method "+name);
  member(methods,name==="indices"?
    `fn indices(&self,)->impl DoubleEndedIterator<Item=I>+ExactSizeIterator+Clone+'static{
      let _=I::new(self.len()); (0..self.len()).map(|n| I::new(n))}`:
    `fn iter_enumerated(&self)->impl DoubleEndedIterator<Item=(I,&T)>+ExactSizeIterator{
      let _=I::new(self.len()); self.raw.iter().enumerate().map(|(n,t)|(I::new(n),t))}`);
}

const checked=new WeakMap<RecordScope,ReturnType<typeof checkIndex>>();
export function verifiedIndex(b:RecordBinding){
  const root=b.owner.parent?.();
  ensure(root&&indexKind(b)&&sameBinding(root.find([b.name]),b),"unverified index binding "+b.name);
  let types=checked.get(root);
  if(!types)checked.set(root,types=checkIndex(root));
  return types;
}

import {includes} from "./clock-inputs";
import {definition} from "./expansion-bridge";
import {read} from "./choice-head";
import {signature} from "./lint-handler";
import type {RecordScope} from "./record-index";
import {need} from "./traversal-model";

function standard(s:RecordScope,want:Record<string,string>){
  for(const [name,path] of Object.entries(want)){
    need(s.find(name.split("::"))?.external===path,"expected standard source "+path);
  }
}

// The tuple contains no state beyond the standard atomic pointer. Accept
// this only for the local static fn pointer tracked by this caller, after
// proving both casts preserve the target and all operations request SeqCst.
export function checkedPointer(s:RecordScope){
  const ar=definition(s,"AtomicRef","struct","rustc_data_structures::atomic_ref");
  standard(ar,{PhantomData:"core::marker::PhantomData",AtomicPtr:"core::sync::atomic::AtomicPtr",
    Ordering:"core::sync::atomic::Ordering","std::ops::Deref":"core::ops::deref::Deref"});
  read(ar.source().tokens,`
    use std::marker::PhantomData;
    use std::sync::atomic::{AtomicPtr,Ordering};
    pub struct AtomicRef<T:'static>(AtomicPtr<T>,PhantomData<&'static T>);
    impl<T:'static> AtomicRef<T>{
      pub const fn new(@initial:&'static T)->AtomicRef<T>{
        AtomicRef(AtomicPtr::new(@initial as *const T as *mut T),PhantomData)
      }
      pub fn swap(&self,@next:&'static T)->&'static T{
        unsafe{&*self.0.swap(@next as *const T as *mut T,Ordering::SeqCst)}
      }
    }
    impl<T:'static> std::ops::Deref for AtomicRef<T>{
      type Target=T;
      fn deref(&self)->&Self::Target{unsafe{&*self.0.load(Ordering::SeqCst)}}
    }`);
}

export function usageSources(s:RecordScope){
  standard(s,{PathBuf:"std::path::PathBuf",SystemTime:"std::time::SystemTime",UNIX_EPOCH:"std::time::UNIX_EPOCH",
    "std::fs::File":"std::fs::File","std::io::BufWriter":"alloc::io::buffered::bufwriter::BufWriter"});
  const hash=definition(s,"StableHash","macro","rustc_macros");
  signature(hash,"decl_derive!([StableHash,attributes(stable_hash)]=>stable_hash::stable_hash_derive)");
  const dep=(name:string,kind:string,owner:string,registry:string)=>{
    const b=s.find(name.split("::"));
    need(b?.kind===kind&&b.owner.id===owner&&b.owner.registry===registry,"missing registry input "+name);
    return b.owner;
  };
  const check=(b:RecordScope,text:string)=>need(includes(b.packageTokens?.()??[],text),text);
  const set=dep("FxHashSet","type","rustc_hash","rustc-hash-2.1.4");
  check(set,"pub type FxHashSet<V> = HashSet<V,FxBuildHasher>;");
  const ser=dep("serde::Serialize","trait","serde_core::ser","serde_core-1.0.229");
  check(ser,"pub trait Serialize{fn serialize<S>(&self,serializer:S)->Result<S::Ok,S::Error>where S:Serializer;");
  const json=dep("serde_json::to_writer","fn","serde_json::ser","serde_json-1.0.157");
  check(json,`pub fn to_writer<W,T>(writer:W,value:&T)->Result<()>
    where W:io::Write,T:?Sized+Serialize,{
      let mut ser=Serializer::new(writer);value.serialize(&mut ser)
    }`);
  check(json,`fn serialize_u128(self,value:u128)->Result<()>{
    self.formatter.write_u128(&mut self.writer,value).map_err(Error::io)
  }`);
}

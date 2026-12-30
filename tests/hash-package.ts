import {join} from "node:path";

// The real registry is optional for the isolated alias and method suites.
export async function hashPackage(dir:string){
  const hash=join(Bun.env.RC2TS_REGISTRY??dir,"rustc-hash-2.1.4");
  if(!Bun.env.RC2TS_REGISTRY){
    await Bun.write(join(hash,"Cargo.toml"),'[package]\nname="rustc-hash"\nversion="2.1.4"\nedition="2021"\n');
    await Bun.write(join(hash,"src/lib.rs"),`use std::collections::{HashMap,HashSet};
use core::hash::{BuildHasher,Hasher};
pub type FxHashMap<K,V>=HashMap<K,V,FxBuildHasher>;
pub type FxHashSet<V>=HashSet<V,FxBuildHasher>;
pub struct FxBuildHasher;
pub struct FxHasher { hash:usize, }
const K:usize=0xf1357aea2e62a9c5;
const SEED1:u64=0x243f6a8885a308d3;
const SEED2:u64=0x13198a2e03707344;
const PREVENT_TRIVIAL_ZERO_COLLAPSE:u64=0xa4093822299f31d0;
impl FxHasher {
  fn add_to_hash(&mut self,i:usize){self.hash=self.hash.wrapping_add(i).wrapping_mul(K);}
}
impl Hasher for FxHasher {
  fn write(&mut self,bytes:&[u8]){self.write_u64(hash_bytes(bytes));}
  fn finish(&self)->u64{let hash=self.hash.rotate_left(26);hash as u64}
}
impl BuildHasher for FxBuildHasher{type Hasher=FxHasher;fn build_hasher(&self)->FxHasher{FxHasher::default()}}`);
  }
  return hash;
}

// Resolve the same canonical definitions with or without a sibling Rust tree.
export async function collectionLibrary(dir:string,additionalStd=""){
  const lib=join(dir,"library");
  async function make(name:string,source:string,deps=""){
    await Bun.write(join(lib,name,"Cargo.toml"),'[package]\nname="'+name+'"\nedition="2024"\n'+deps);
    await Bun.write(join(lib,name,"src/lib.rs"),source);
  }
  await make("core",`pub mod hash { pub trait BuildHasher {} pub trait Hasher {} }
    pub mod default {pub trait Default {fn default()->Self;}}
    pub mod convert {pub trait From<T> {fn from(t:T)->Self;}}
    pub mod iter {pub trait FromIterator<T>{} pub trait Extend<T>{} pub trait Iterator {type Item;}}`);
  await make("alloc",`pub mod collections {pub mod btree {pub mod map {pub struct BTreeMap<K,V>{}}}
    pub use self::btree::map::BTreeMap;}`,'[dependencies]\ncore={path="../core"}');
  await make("std",`${additionalStd}
pub mod collections {
    pub use alloc::collections::BTreeMap;
    mod hash {pub mod map {pub struct HashMap<K,V,S=RandomState>{}} pub mod set {pub struct HashSet<T,S=RandomState>{}}}
    pub use self::hash::{map::HashMap,set::HashSet};
  }
  pub mod prelude { pub mod rust_2024 {
    pub use core::{default::Default,convert::From,iter::{FromIterator,Extend,Iterator}};
  }}`,'[dependencies]\ncore={path="../core"}\nalloc={path="../alloc"}');
  return lib;
}

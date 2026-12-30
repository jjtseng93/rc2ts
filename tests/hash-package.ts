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

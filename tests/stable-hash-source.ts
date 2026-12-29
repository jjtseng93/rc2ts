import {join} from "node:path";

export async function stableHashSource(dir:string){
  const dep=join(dir,"rustc-stable-hash-0.1.2");
  // Minimal external type declarations, with no copied implementation.
  await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="rustc-stable-hash"\nversion="0.1.2"\nedition="2021"\n');
  await Bun.write(join(dep,"src/lib.rs"),"mod sip128;mod stable_hasher;pub use sip128::SipHasher128Hash;pub use stable_hasher::FromStableHash;");
  await Bun.write(join(dep,"src/stable_hasher.rs"),"pub trait FromStableHash:Sized{type Hash;fn from(hash:Self::Hash)->Self;}");
  const tuple=(n:number)=>Bun.write(join(dep,"src/sip128.rs"),"pub struct SipHasher128Hash(pub [u64;"+n+"]);");
  await tuple(2);
  return {dep,tuple};
}

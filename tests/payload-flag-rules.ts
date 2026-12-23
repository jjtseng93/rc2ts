import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";

// Supply a declarative package to the normal resolver. This fixture exposes
// the same impl chain to tests that run without a local registry.
export const rules=`
pub trait Bits { const EMPTY: Self; }
macro_rules! impl_bits { ($t:ty, $i:ty,) => { impl Bits for $t { const EMPTY: $t = 0; } } }
impl_bits!(u8,i8,);
impl_bits!(u16,i16,);
impl_bits!(u32,i32,);
#[macro_export] macro_rules! bitflags {
  (impl $name:ident : $ty:ty { $($fields:tt)* }) => {
    $crate::__impl_public_bitflags_consts! { $name $($fields)* }
    $crate::__impl_public_bitflags! { $name $ty }
    $crate::__impl_public_bitflags_ops! { $name }
  }
}
#[macro_export] macro_rules! __impl_public_bitflags_consts {
  ($name:ident $(const $id:ident = $value:expr;)*) => {
    impl $name { $(pub const $id: Self = Self::from_bits_retain($value);)* }
  }
}
#[macro_export] macro_rules! __impl_public_bitflags {
  ($name:ident $ty:ty) => { $crate::__impl_bitflags! { $name $ty } }
}
#[macro_export] macro_rules! __impl_bitflags {
  ($name:ident $ty:ty) => { impl $name {
    pub const fn from_bits_retain(bits: $ty) -> Self { Self(bits) }
    pub const fn union(self, other: Self) -> Self {Self(self.0 | other.0)}
    pub fn insert(&mut self,other:Self){ *self=Self(self.0).union(other); }
    pub const fn empty() -> Self { Self(<$ty as $crate::Bits>::EMPTY) }
    pub const fn contains(&self, other: Self) -> bool { self.0 & other.0 == other.0 }
  } }
}
#[macro_export] macro_rules! __impl_public_bitflags_ops {
  ($name:ident) => {
    impl $crate::__private::core::ops::BitOr for $name {
      type Output = Self;
      fn bitor(self, other: $name) -> Self {self.union(other)}
    }
    impl $crate::__private::core::ops::BitOrAssign for $name {
      #[inline] fn bitor_assign(&mut self, other: Self) { self.insert(other); }
    }
  }
}`;

export function flagSource(path:string,source=rules){
  mkdirSync(join(path,"src"),{recursive:true});
  writeFileSync(join(path,"Cargo.toml"),'[package]\nname="bitflags"\nversion="2.13.2"\nedition="2021"');
  writeFileSync(join(path,"src/lib.rs"),source);
  return path;
}

let fixture:string|undefined;
export function flagIndex(src:string,out:string){
  if(!fixture){
    const root=mkdtempSync(join(tmpdir(),"rc2ts-inline-flags-"));
    process.once("exit",()=>rmSync(root,{recursive:true,force:true}));
    fixture=flagSource(root);
  }
  return moduleIndex(src,out,hostCfg(),undefined,undefined,[fixture]);
}

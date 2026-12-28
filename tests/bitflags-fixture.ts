// Minimal declarative macros exercise the same forwarding chain as the
// supplied bitflags package without requiring a registry for unit tests.
export const flagSources={
  "../flags/Cargo.toml":'[package]\nname="bitflags"\nversion="2.13.2"\nedition="2021"',
  "../flags/src/lib.rs":`
pub trait Bits { const EMPTY: Self; }
macro_rules! impl_bits { ($t:ty, $i:ty,) => { impl Bits for $t { const EMPTY: $t = 0; } } }
impl_bits!(u8,i8,);
#[macro_export] macro_rules! bitflags {
  ($(#[$attr:meta])* pub struct $name:ident : $ty:ty { $($fields:tt)* }) => {
    $crate::__declare_public_bitflags! { $name }
    $crate::__impl_public_bitflags_consts! { $name $($fields)* }
    $crate::__impl_public_bitflags_forward! { $name }
    $crate::__impl_internal_bitflags! { $ty }
  }
}
#[macro_export] macro_rules! __declare_public_bitflags {
  ($name:ident) => { pub struct $name(<$name as $crate::__private::PublicFlags>::Internal); }
}
#[macro_export] macro_rules! __impl_public_bitflags_consts {
  ($name:ident $(const $id:ident = $value:expr;)*) => {
    impl $name { $(pub const $id: Self = Self::from_bits_retain($value);)* }
  }
}
#[macro_export] macro_rules! __impl_public_bitflags_forward {
  ($name:ident) => { $crate::__impl_bitflags! { $name { Self(InternalBitFlags::empty()) } { self.0.contains(other.0) } } }
}
#[macro_export] macro_rules! __impl_internal_bitflags {
  ($ty:ty) => { $crate::__impl_public_bitflags! { $ty } }
}
#[macro_export] macro_rules! __impl_public_bitflags {
  ($ty:ty) => { $crate::__impl_bitflags! { InternalBitFlags { Self(<$ty as $crate::Bits>::EMPTY) } { self.0 & other.0 == other.0 } } }
}
#[macro_export] macro_rules! __impl_bitflags {
  ($name:ident $body:block $contains:block) => { impl $name {
    pub const fn empty() -> Self $body
    pub const fn contains(&self, other: Self) -> bool $contains
  } }
}`
};
export const implFlagRules=flagSources["../flags/src/lib.rs"]
    .replace("macro_rules! bitflags {",`macro_rules! bitflags {
      (impl $name:ident : $ty:ty { $($fields:tt)* }) => {
        $crate::__impl_public_bitflags_consts! { $name $($fields)* }
        $crate::__impl_public_bitflags! { $name $ty }
        $crate::__impl_public_bitflags_ops! { $name }
      };`)
    .replace("macro_rules! __impl_public_bitflags {",`macro_rules! __impl_public_bitflags_ops {
      ($name:ident) => { impl BitOr for $name {
        fn bitor(self, other: $name) -> Self {self.union(other)}
      } }
    }
    #[macro_export] macro_rules! __impl_public_bitflags {
      ($name:ident $ty:ty) => {
        $crate::__impl_bitflags! { $name { Self(<$ty as $crate::Bits>::EMPTY) } { self.0 & other.0 == other.0 } }
      };`)
    .replace("pub const fn empty()",`pub const fn from_bits_retain(bits: u8) -> Self { Self(bits) }
      pub const fn union(self, other: Self) -> Self {Self(self.0 | other.0)}
      pub const fn empty()`);

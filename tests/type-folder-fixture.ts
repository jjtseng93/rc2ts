// Minimal macro providers for an offline registry. Exercise the actual
// Rust input and all checked expansion layers, including BitOr forwarding.
export const bits=`
pub trait Bits { const EMPTY: Self; }
macro_rules! impl_bits { ($t:ty, $i:ty,) => { impl Bits for $t { const EMPTY: $t = 0; } } }
impl_bits!(u32,i32,);
#[macro_export] macro_rules! bitflags {
  ($(#[$attr:meta])* pub struct $name:ident : $ty:ty { $($fields:tt)* }) => {
    $crate::__declare_public_bitflags! { $name }
    $crate::__impl_public_bitflags_consts! { $name $($fields)* }
    $crate::__impl_public_bitflags_forward! { $name $ty }
    $crate::__impl_internal_bitflags! { $ty }
    $crate::__impl_public_bitflags_ops! { $name }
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
  ($name:ident $ty:ty) => { $crate::__impl_bitflags! { $name { Self(InternalBitFlags::empty()) } {
    pub const fn bits(&self) -> $ty { self.0.bits() }
    pub const fn from_bits_retain(bits:$ty)->Self { Self(InternalBitFlags::from_bits_retain(bits)) }
    pub const fn union(self,other: Self)->Self { Self(self.0.union(other.0)) }
  } } }
}
#[macro_export] macro_rules! __impl_internal_bitflags {
  ($ty:ty) => { $crate::__impl_public_bitflags! { $ty } }
}
#[macro_export] macro_rules! __impl_public_bitflags {
  ($ty:ty) => { $crate::__impl_bitflags! { InternalBitFlags { Self(<$ty as $crate::Bits>::EMPTY) } {
    pub const fn bits(&self)->$ty { self.0 }
    pub const fn from_bits_retain(bits:$ty)->Self { Self(bits) }
    pub const fn union(self,other: Self)->Self { Self(self.0 | other.0) }
  } } }
}
#[macro_export] macro_rules! __impl_bitflags {
  ($name:ident $empty:block { $($body:tt)* }) => { impl $name { pub const fn empty()->Self $empty $($body)* } }
}
#[macro_export] macro_rules! __impl_public_bitflags_ops {
  ($name:ident) => {
    impl $crate::__private::core::ops::BitOr for $name {
      type Output=Self;
      fn bitor(self,other:$name)->Self{self.union(other)}
    }
  }
}`;

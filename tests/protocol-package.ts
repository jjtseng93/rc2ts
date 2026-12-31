import {join} from "node:path";
import {deriveRegistration} from "./derivation";

export async function protocolPackage(dir:string){
  const lib=join(dir,"sys"),derive=join(dir,"derive");
  for(const name of ["core","std"]){
    const deps=name==="std"?'\n[dependencies]\ncore={path="../core"}':"";
    await Bun.write(join(lib,name,"Cargo.toml"),'[package]\nname="'+name+'"\nedition="2024"'+deps);
  }
  await Bun.write(join(lib,"core/src/lib.rs"),`
    pub mod borrow { pub trait Borrow<T> { fn borrow(&self) -> &T; } }
    pub mod fmt { pub trait Debug {} pub trait Display {} }
    pub mod hash { pub trait Hash {} }
    pub mod ops { mod deref { pub trait Deref { type Target; fn deref(&self) -> &Self::Target; } } pub use deref::Deref; }
    pub mod marker { pub trait Sized {} pub trait Copy {} }
    pub mod clone { pub trait Clone {} }
    pub mod cmp { pub trait Eq {} pub trait PartialEq {} }`);
  await Bun.write(join(lib,"std/src/lib.rs"),`
    pub use core::{borrow,fmt,hash,ops};
    pub mod prelude { pub mod rust_2024 { pub use core::{marker::{Sized,Copy},clone::Clone,cmp::{Eq,PartialEq}}; } }`);
  await Bun.write(join(derive,"Cargo.toml"),'[package]\nname="derive-where"\nversion="1.7.0"\nedition="2021"\n[lib]\nproc-macro=true\n');
  // Only macro registration is needed. The constraints are read from the
  // actual declarations in the compiler tree.
  await Bun.write(join(derive,"src/lib.rs"),
    "#[proc_macro_attribute] pub fn derive_where(args:TokenStream,item:TokenStream)->TokenStream { item }");
  return {lib,deps:[derive],syn:await deriveRegistration(dir)};
}

import {join} from "node:path";

export async function predicateSources(dir:string){
  const sys=join(dir,"library");
  for(const crate of ["std","core"])await Bun.write(join(sys,crate,"Cargo.toml"),'[package]\nname="'+crate+'"\nedition="2024"\n');
  await Bun.write(join(sys,"std/src/lib.rs"),"pub use core::{str,fmt}; pub mod sync {pub struct Arc<T>(T);}");
  await Bun.write(join(sys,"core/src/lib.rs"),"pub mod fmt {pub trait Debug{}} pub mod str {pub mod traits {pub trait FromStr{}} pub use traits::FromStr;}");
  const dep=join(dir,"tracing-0.1.0");
  await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="tracing"\nversion="0.1.0"\nedition="2021"\n');
  await Bun.write(join(dep,"src/lib.rs"),"mod macros;");
  await Bun.write(join(dep,"src/macros.rs"),`
#[macro_export] macro_rules! debug {
  (?$k:ident, $($arg:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::DEBUG, { ?$k, $($arg)* }) };
  ($($t:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::DEBUG, $($t)*) };
}`);
  return {sys,dep};
}

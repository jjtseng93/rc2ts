import {join} from "node:path";

export async function passSources(dir:string,level="TRACE"){
  const dep=join(dir,"tracing-0.1.0"),hash=join(dir,"hash"),attr=join(dir,"tracing-attributes");
  await Bun.write(join(attr,"Cargo.toml"),'[package]\nname="tracing-attributes"\nversion="0.1.0"\nedition="2021"\n[lib]\nproc-macro=true\n');
  await Bun.write(join(attr,"src/lib.rs"),'#[proc_macro_attribute] pub fn instrument(_opts: TokenStream, item: TokenStream) -> TokenStream { item }');
  await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="tracing"\nversion="0.1.0"\nedition="2021"\n[dependencies]\ntracing-attributes="0.1"\n');
  await Bun.write(join(dep,"src/lib.rs"),'mod macros; pub use tracing_attributes::instrument;');
  await Bun.write(join(dep,"src/macros.rs"),`
#[macro_export]
macro_rules! trace {
  ($k:ident = %$v:ident, $($t:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::${level}, { $k = %$v, $($t)* }) };
  ($($t:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::${level}, $($t)*) };
}`);
  await Bun.write(join(hash,"Cargo.toml"),'[package]\nname="rustc-hash"\nversion="2.1.4"\nedition="2021"\n');
  await Bun.write(join(hash,"src/lib.rs"),"pub type FxHashMap<K,V> = std::collections::HashMap<K,V,FxBuildHasher>; pub struct FxBuildHasher;");
  return [dep,hash,attr];
}

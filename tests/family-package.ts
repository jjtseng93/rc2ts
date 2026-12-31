import {join} from "node:path";
import {protocolPackage} from "./protocol-package";

// Only the library metadata and proc-macro registrations need fixtures.
// Contexts, data types, implementations and methods come from compiler/.
export async function familyPackage(dir:string){
  const pkg=await protocolPackage(dir);
  const additions=[
    [join(pkg.lib,"core/src/lib.rs"),`
      pub mod macros {
        #[macro_export]
        macro_rules! debug_assert_matches { ($e:expr,$p:pat) => { debug_assert!(matches!($e,$p)) }; }
      }
      pub mod iter { pub struct Copied<I>(I); }
      pub mod slice { pub struct Iter<'a,T>(&'a [T]); }
    `],
    [join(pkg.lib,"std/src/lib.rs"),"pub use core::{debug_assert_matches,iter,slice};"],
    [join(pkg.deps[0],"src/lib.rs"),`
      #[proc_macro_derive(DeriveWhere, attributes(derive_where))]
      pub fn helper(input:TokenStream)->TokenStream { input }
    `]
  ];
  for(const [file,source] of additions)await Bun.write(file,(await Bun.file(file).text())+"\n"+source);
  return pkg;
}

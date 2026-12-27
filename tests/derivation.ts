import {join} from "node:path";

export async function deriveRegistration(dir:string){
    const syn=join(dir,"syn.rs");
    // Supply the proc-macro registration locally. The handler being
    // inspected is the original Rust implementation in the compiler tree.
    await Bun.write(syn,`#[macro_export]
macro_rules! decl_derive {
  ([$name:ident $($attr:tt)*] => $(#[$doc:meta])* $handler:path) => {
    #[proc_macro_derive($name $($attr)*)]
    pub fn $name(input: TokenStream) -> TokenStream {
        helper::MacroResult::into_stream($handler(input))
    }
  };
}`);
    return new Map([["synstructure",{file:syn}]]);
}

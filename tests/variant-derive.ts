import {join} from "node:path";

export async function deriveWhereSource(dir:string){
    const ext=join(dir,"derive-where");
    await Bun.write(join(ext,"Cargo.toml"),'[package]\nname="derive-where"\nversion="1.7.0"\nedition="2024"\n[lib]\nproc-macro=true');
    await Bun.write(join(ext,"src/lib.rs"),'#[proc_macro_attribute] pub fn derive_where(args:TokenStream, item:TokenStream)->TokenStream{item}\n#[proc_macro_derive(DeriveWhere, attributes(derive_where))] pub fn expand(input: TokenStream) -> TokenStream { input }');
    return ext;
}

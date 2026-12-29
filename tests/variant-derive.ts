import {join} from "node:path";

export async function deriveWhereSource(dir:string){
    const ext=join(dir,"derive-where");
    await Bun.write(join(ext,"Cargo.toml"),'[package]\nname="derive-where"\nversion="1.7.0"\nedition="2024"\n[lib]\nproc-macro=true');
    await Bun.write(join(ext,"src/lib.rs"),'#[proc_macro_attribute] pub fn derive_where(args:TokenStream, item:TokenStream)->TokenStream{item}\n#[proc_macro_derive(DeriveWhere, attributes(derive_where))] pub fn expand(input: TokenStream) -> TokenStream { input }');
    return ext;
}

export async function constSources(dir:string){
    const pkg=join(dir,"rustc-stable-hash");
    await Bun.write(join(pkg,"Cargo.toml"),'[package]\nname="rustc-stable-hash"\nversion="0.1.2"\nedition="2021"\n[features]\nnightly=[]\n');
    await Bun.write(join(pkg,"src/lib.rs"),"pub mod hashers { pub struct Wrapper<T>(T); pub type StableSipHasher128 = Wrapper<u64>; } pub use hashers::*;");
    return [pkg,await deriveWhereSource(dir)];
}

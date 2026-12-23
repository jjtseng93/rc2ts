import {expect,test} from "bun:test";
import {cpSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {moduleIndex} from "../src/modules";
import {payloadCases,payloadProjection} from "../src/payload-inputs";
import {similarity,SimilarityError} from "../src/similarity";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

const root=join(import.meta.dir,"..");
const read=(file:string)=>readFileSync(join(root,file),"utf8");

test("unit enum symbols preserve both Rust namespaces and the original lint records",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-enum-symbols-"));
  try{
    const src=read("compiler/rustc_attr_ir/src/lint.rs"),out="output/rustc_attr_ir/src/";
    const ts=read(out+"lint.ts"),types=read(out+"@lint.d.ts");
    expect(similarity(src,ts)).toBeGreaterThanOrEqual(.6);
    expect(ts).toContain("export function sym(self: LintCheckKind): Symbol");
    expect(ts).toContain("reason: Option<Symbol>");
    expect(ts).toContain("/// The span of the entire lint name.");
    expect(ts).toContain("$PrintAttribute");
    expect(types).toContain("PrintAttribute as $PrintAttribute");
    expect(types).toContain("export type { PrintAttribute }");
    expect(types).toContain("export type Option<T> = T | null;");
    expect(read(out+"data_structures.AttributeKind.variants.ts")).toContain('import { LintCheck } from "rustc_attr_ir/lint";');
    const direct=buildProbe(dir,out+"lint.ts");
    expect(direct.causes,direct.log).toBe(0);
    const entry=join(import.meta.dir,"enum-symbols-aot.ts"),{causes,log,probe}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const run=Bun.spawnSync(command);
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString().trim()).toBe("allow\nwarn\ndeny\nforbid\nexpect");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("resolve renamed and Unicode symbols through their original declaration, checking match coverage",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-enum-symbols-"));
  try{
    const input=join(dir,"src"),out=join(dir,"out"),file=join(input,"app/src/gallery.rs");
    cpSync(join(root,"compiler/rustc_macros"),join(input,"rustc_macros"),{recursive:true});
    const write=(path:string,text:string)=>Bun.write(join(input,path),text);
    await write("span/Cargo.toml",'[package]\nname="rustc_span"\nedition="2024"\n[dependencies]\nrustc_macros={path="../rustc_macros"}');
    await write("span/src/lib.rs","pub mod symbol; pub use symbol::{Symbol,sym};");
    await write("span/src/symbol.rs",`
      use rustc_macros::symbols;
      pub struct Symbol(u32);
      symbols! { Keywords {} Symbols { cat: "🐈", tree: "松樹🌲", } }
      pub mod sym { pub use super::sym_generated::*; }
    `);
    await write("app/Cargo.toml",'[package]\nname="app"\nedition="2024"\n[dependencies]\nrustc_span={path="../span"}');
    await write("app/src/lib.rs","pub mod gallery;");
    const rs=`use rustc_span::{Symbol as Mark, sym as icons};
pub enum GalleryItem {
    Animal,
    Plant,
    Tree,
}
impl GalleryItem {
    /// 分類 🐈
    pub fn icon(self) -> Mark {
        match self {
            GalleryItem::Animal => icons::cat,
            // 植物 🎋
            GalleryItem::Plant | GalleryItem::Tree => icons::tree,
        }
    }
    pub fn fallback(&self) -> Mark {
        match *self {
            Self::Plant => icons::tree,
            _ => icons::cat,
        }
    }
}`;
    await Bun.write(file,rs);
    const index=moduleIndex(input,out),entry=index.target(file);
    const render=(s:string)=>translate(s,entry,index.resolver(file,entry,()=>undefined,true));
    const ts=render(rs);
    expect(ts).toContain("/// 分類 🐈");
    expect(ts).toContain("// 植物 🎋");
    expect(ts).toContain('case GalleryItem.Animal: return "🐈"');
    expect(ts).toContain('case GalleryItem.Tree: return "松樹🌲"');
    expect(ts).toContain("default:");
    await Bun.write(entry,ts);
    await index.writePaths(new Map([[file,ts]]));
    const {causes,log}=buildProbe(dir,entry,join(out,"tsconfig.json"));
    expect(causes,log).toBe(0);
    const {GalleryItem,icon,fallback}=await import(entry);
    expect(icon(GalleryItem.Animal)).toBe("🐈");
    expect(icon(GalleryItem.Tree)).toBe("松樹🌲");
    expect(icon(GalleryItem.Plant)).toBe("松樹🌲");
    expect(fallback(GalleryItem.Tree)).toBe("🐈");
    for(const [before,after] of [
      ["icons::cat","icons::absent"],["icons::tree","other::tree"],["icons::tree","icons::tree()"],
      ["GalleryItem::Animal","GalleryItem::Plant"],["GalleryItem::Animal","Other::Animal"],
      ["GalleryItem::Animal","GalleryItem::Absent"],[" | GalleryItem::Tree",""],
      ["icons::cat,","icons::cat, _ => icons::cat,"],["pub fn icon","#[test] pub fn icon"],
      ["pub fn fallback","pub fn icon"],["-> Mark","-> Other"],["match *self","match other"],
    ]){
      expect(rs).toContain(before);
      expect(()=>render(rs.replace(before,after)),after).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);


test("a complete named record provider is checked before the independent projection gate",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-payload-field-"));
  try{
    const root=join(dir,"src"),out=join(dir,"out");
    const file=join(root,"app/src/list.rs"),record=join(root,"app/src/fields.rs");
    await Bun.write(join(root,"app/Cargo.toml"),'[package]\nname="app"\nedition="2021"');
    await Bun.write(join(root,"app/src/lib.rs"),"pub mod list; pub mod fields;");
    const fields="pub enum Selection { North, South } pub struct Envelope { pub selected: Selection, pub fallback: Selection, }";
    await Bun.write(file,"use crate::fields::Envelope; pub enum Event { Saved(Envelope) }");
    await Bun.write(record,fields);
    const index=moduleIndex(root,out),entry=index.target(file),dest=index.target(record);
    const provider=translate(fields,dest,index.resolver(record,dest,()=>undefined,true));
    function projection(source:string){
      const resolver=index.resolver(file,entry,f=>f===record?source:undefined,true);
      const ctx=resolver.recordIndex!(),b=ctx.scope.find(["Event"])!;
      return payloadProjection(ctx,b,payloadCases(b),new Set(),new Map());
    }
    for(const [before,after] of [
      ["fallback: Selection","fallback: string"],["fallback: Selection,",""],["selected: Selection","other: Selection"],
      ["export interface Envelope","interface Envelope"],["export interface Envelope","export enum Envelope"],
    ])expect(()=>projection(provider.replace(before,after))).toThrow("unverified field export");
    // The provider is valid. This one-variant projection is still too small.
    expect(()=>projection(provider)).toThrow(SimilarityError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {deriveStructure} from "../src/derive-structure";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {type_visitable_derive} from "../output/rustc_macros/src/type_visitable";
import {type_foldable_derive} from "../output/rustc_macros/src/type_foldable";
import {lift_derive} from "../output/rustc_macros/src/lift";
import {print_attribute} from "../output/rustc_macros/src/print_attribute";
import {visitable_derive} from "../output/rustc_macros/src/visitable";
import {buildProbe} from "./native-audit";

const root=resolve(import.meta.dir,"..");
const modules=["type_visitable","type_foldable","lift","visitable","print_attribute","serialize","stable_hash"];
const text=(id:string,suffix="rs")=>readFileSync(join(root,suffix==="rs"?"compiler":"output","rustc_macros/src",id+"."+suffix),"utf8");

test("Rust imports, callback signatures and interpolated bindings are checked before emission",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"syn-imports-"));
  try{
    const src=join(dir,"compiler"),out=join(dir,"output"),lib=join(src,"handler"),file=join(lib,"src/actions.rs");
    const declarations=[
      ["synstructure","0.14.0","pub struct Structure<'s>(&'s str);pub struct BindingInfo<'s>(&'s str);pub enum AddBounds{Generics,Fields} pub enum BindStyle{Ref,RefMut,Move,MoveMut}"],
      ["syn","3.0.10","pub enum Data{Union,Struct,Enum} pub struct Attribute;pub struct Field;pub enum Type{Reference} pub mod spanned {pub trait Spanned {}} pub enum Fields{Named,Unnamed,Unit} pub use proc_macro2::Ident;pub fn Ident(_:u8)->Ident{panic!()} #[macro_export] macro_rules! parse_quote { ($tt:tt)=>{$tt}; }"],
      ["quote","1.0.47","pub trait ToTokens {} #[macro_export] macro_rules! format_ident { ($tt:tt)=>{$tt}; } #[macro_export] macro_rules! quote_spanned { ($tt:tt)=>{$tt}; } #[macro_export] macro_rules! quote { ($tt:tt)=>{$tt}; }"],
      ["proc-macro2","1.0.107","pub struct TokenStream; pub struct Ident;"]
    ];
    const deps:string[]=[];
    for(const [name,version,source] of declarations){
      const path=join(dir,name+"-"+version);deps.push(path);
      await Bun.write(join(path,"Cargo.toml"),'[package]\nname="'+name+'"\nversion="'+version+'"\nedition="2024"');
      await Bun.write(join(path,"src/lib.rs"),source);
    }
    await Bun.write(join(lib,"Cargo.toml"),'[package]\nname="handler"\nversion="0.0.0"\nedition="2024"\n[dependencies]\n'+
      declarations.map(([n,v])=>n+'="='+v+'"').join("\n"));
    await Bun.write(join(lib,"src/lib.rs"),"mod actions;");
    async function emit(input:string,arch="arm64"){
      await Bun.write(file,input);
      const index=moduleIndex(src,out,hostCfg(arch),new Map(),undefined,deps);
      const target=index.target(file);
      return translate(input,target,index.resolver(file,target,()=>undefined,true));
    }
    for(const id of modules){
      const rs=text(id),ts=text(id,"ts");
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
      for(const arch of ["arm64","x64"])expect(ts).toEndWith(await emit(rs,arch));
    }
    const original=text("type_visitable");
    expect(await emit(original.replaceAll("type_visitable_derive","walk_fields").replaceAll("ignored","skipped")
      .replace('"ignore"','"除外"'))).toContain('is_ident("除外")');
    for(const input of [
      original.replace("#bind,","#missing,"),
      original.replace("s.filter","s.select"),
      original.replace("mut s:","s:"),
      original.replace("s.filter(|bi|","s.filter(|bi,ctx|"),
      original.replace("quote::quote","syn::quote"),
      original.replace("synstructure::AddBounds::Generics","synstructure::AddBounds::Both"),
      original.replace("!ignored","ignored + 1"),
      text("type_foldable").replace("bind.to_token_stream()","bind.missing()"),
      text("print_attribute").replace("#(#disps)*","#(#disps)+"),
      text("print_attribute").replace("field.ident.as_ref()","field.missing.as_ref()"),
      text("print_attribute").replace("Fields::Unnamed","Fields::Named"),
      text("serialize").replace("field.ty.span()", "field.ident.span()"),
      text("serialize").replace("syn::Type::Reference", "syn::Type::Array"),
      text("serialize").replace("u8::MAX", "u16::MAX"),
      text("serialize").replace("vi.bindings().is_empty()", "vi.fields().is_empty()"),
      text("stable_hash").replace("1..=256", "1..=257"),
      text("stable_hash").replace("0u16..", "0u8.."),
      text("stable_hash").replace("Normal,", "Normal(u8),"),
      text("stable_hash").replace("attr.meta", "attr.missing")
    ])await expect(emit(input)).rejects.toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

const decl=`enum 資料<'tcx, T, U: Clone = String> where T: Copy {
    Leaf,
    Pair(#[type_visitable(ignore)] #[type_foldable(identity)] #[visitable(ignore)] T,
         #[visitable(extra = (2,3))] U),
    Record { 索引: U, #[type_visitable(ignore)] #[type_foldable(identity)] #[visitable(ignore)] other: T }
}`;
const compact=(s:string)=>rustTokens(s).join("");
test("syntax expansion keeps variant order, generic bounds, filters, tuple indices and mutable bindings",()=>{
  const visit=compact(type_visitable_derive(deriveStructure(decl)));
  expect(visit).toContain("impl<'tcx,T,U:Clone>");
  expect(visit).toContain("for資料<'tcx,T,U>whereT:Copy,U:::rustc_middle");
  expect(visit).not.toContain("T:::rustc_middle");
  expect(visit).toContain("資料::Pair(_,ref__binding_1,)=>");
  expect(visit).toContain("資料::Record{索引:ref__binding_0,..}=>");
  expect(visit.match(/TypeVisitable::visit_with/g)).toHaveLength(2);
  const folded=type_foldable_derive(deriveStructure(decl));
  expect(folded).not.toContain(":::");
  const fold=compact(folded);
  expect(fold).toContain("資料::Pair(__binding_0,::rustc_middle::ty::TypeFoldable::try_fold_with(__binding_1,__folder)?,)");
  expect(fold).toContain("other:__binding_1,");
  expect(fold.match(/TypeFoldable::fold_with/g)).toHaveLength(2);
  const lift=compact(lift_derive(deriveStructure(decl)));
  expect(lift).toContain("typeLifted=資料<'__lifted,T::Lifted,U::Lifted>;");
  expect(lift.match(/__tcx.lift\(/g)).toHaveLength(4);
  const ast=compact(visitable_derive(deriveStructure(decl)));
  expect(ast).toContain("impl<'__ast,'tcx,__V,T,U:Clone>");
  expect(ast).toContain("::Pair(refmut__binding_0,refmut__binding_1,)");
  expect(ast).toContain("visit(__binding_1,__visitor,(2,3))");
  expect(ast).toContain("visit_mut(__binding_1,__visitor,(2,3))");
  expect(ast).not.toContain("visit(__binding_0,__visitor,(2,3))");
  for(const emit of [type_visitable_derive,type_foldable_derive,visitable_derive])
    expect(()=>emit(deriveStructure("union U { x: u8 }"))).toThrow("cannot derive on union");
  expect(()=>lift_derive(deriveStructure("struct S;"))).toThrow();
  expect(compact(type_visitable_derive(deriveStructure("struct S<T>(pub T);")))).toContain("impl<'tcx,T>");
  expect(compact(visitable_derive(deriveStructure('struct S(#[visitable(extra = "🦀")] u32);')))).toContain('__visitor,"🦀"');
});

test("all four handlers in one native caller match the same JIT token streams",()=>{
  const dir=mkdtempSync(join(tmpdir(),"syn-expand-"));
  try{
    const path=join(import.meta.dir,"syn-derive-aot.ts");
    const {causes,probe,log}=buildProbe(dir,path);
    expect(causes,log).toBe(0);
    const expected=[type_visitable_derive,type_foldable_derive,lift_derive,visitable_derive].map(f=>f(deriveStructure(decl)));
    const single="struct Tree<T>{child:T}";
    expected.push(type_visitable_derive(deriveStructure(single)),type_foldable_derive(deriveStructure(single)));
    const wanted=expected.flatMap(x=>rustTokens(x));
    for(const cmd of [[process.execPath,path],[probe]]){
      const run=Bun.spawnSync(cmd,{cwd:root});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(rustTokens(run.stdout.toString())).toEqual(wanted);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

test("real MIR data skips coverage while visiting and keeps the same field when folding",()=>{
  const source=readFileSync(join(root,"compiler/rustc_middle/src/mir/mod.rs"),"utf8");
  const start=source.indexOf("pub struct Body<'tcx> {");
  expect(start).toBeGreaterThan(0);
  const body=source.slice(start,source.indexOf("\n}",start)+2);
  const visit=type_visitable_derive(deriveStructure(body)),fold=type_foldable_derive(deriveStructure(body));
  expect(visit).not.toContain("coverage_mir_info");
  expect(visit).toContain("basic_blocks: ref __binding_0");
  expect(visit.match(/TypeVisitable::visit_with/g)).toHaveLength(17);
  expect(fold.match(/coverage_mir_info: __binding_17/g)).toHaveLength(4);
  expect(fold.match(/TypeFoldable::try_fold_with/g)).toHaveLength(17);
  expect(fold.match(/TypeFoldable::fold_with/g)).toHaveLength(17);
});

test("nested quote repetitions and union diagnostics retain Rust identifiers and UTF-8 byte spans",()=>{
  const input="enum Attr<T>{Record{類別:Box<T>,count:usize},Value(u8,u16),End}";
  const successful=print_attribute(deriveStructure(input));
  expect(successful.span).toBeNull();
  const text=compact(successful.toString());
  expect(text).toContain("whereBox<T>:PrintAttribute,T:PrintAttribute");
  expect(text).toContain("Self::Record{類別,count}=>");
  expect(text).toContain('word("類別")');
  expect(text).toContain("iftrue&&!類別.should_render()&&!count.should_render()");
  expect(text).toContain("Self::Value(f0,f1)=>");
  expect(text).toContain('Self::End=>{__p.word("End")}');
  const record=print_attribute(deriveStructure("struct Record<T>{類別:Box<T>,count:usize}"));
  expect(compact(record.toString())).toContain("letSelf{類別,count}=self;");
  const error=print_attribute(deriveStructure("//🦀\nunion Bad{a:u8}"));
  expect(error.span?.start).toBe(7);
  expect(error.span?.end).toBe(12);
  expect(error.toString()).toContain("can't derive PrintAttribute on unions");
  const want=[successful,record,error].flatMap(t=>rustTokens(t.toString()));
  const dir=mkdtempSync(join(tmpdir(),"quoted-print-"));
  try{
    const entry=join(import.meta.dir,"syn-print-aot.ts");
    const {causes,log,probe}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const run=Bun.spawnSync(cmd,{cwd:root});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(rustTokens(run.stdout.toString())).toEqual(want);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

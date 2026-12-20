import {similarity} from "../src/similarity";
import {genericTuple,namedFields} from "../src/generic-tuple";
import {bootstrapUse,readDirective,type Directives,type ResolveUse} from "../src/use";
import {expect,test} from "bun:test";
import {hostCfg,rustTokens} from "../src/rust";
import {Groups} from "../src/source-groups";
import {functionHeader,parameter,parts} from "../src/item-syntax";
import {scalarSignature} from "../src/scalar-block";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {existsSync,mkdtempSync,rmSync} from "node:fs";
import {translate} from "../src/translate";
import {moduleIndex} from "../src/modules";

test("comments after derives stay attached to the declaration and preserve UTF-8",()=>{
  const text="#[derive(Clone)]\n// 🦀 說明\n#[derive(Debug)]\n/// 文字\npub enum Visible { Left, Right }";
  expect(translate(text)).toContain("// #[derive(Clone)]\n// 🦀 說明\n// #[derive(Debug)]\n/// 文字\nexport enum Visible");
});

test("untranslated items identify macro calls and definitions independently of visibility",()=>{
  for(const [source,reason] of [
    ["macro_rules! make { ($arg:tt) => { fn f() {} } }","項目巨集定義 macro_rules!"],
    ["pub macro make() {}","項目巨集定義 macro"],
    ["declare_lint! { pub LEFT, Warn, \"🦀\" }","項目巨集呼叫 declare_lint!"],
    ["crate::規則::r#type! { pub struct A; }","項目巨集呼叫 crate::規則::r#type!"],
    ["::a::b!(42);","項目巨集呼叫 ::a::b!"],
    ["unsafe extern \"C\" { fn f(); }","項目 unsafe extern"],
    ["unsafe impl T for A {}","項目 unsafe impl"],
  ])expect(()=>translate(source)).toThrow(reason);
});

test("module and program signatures agree on nested types, lifetime parameters and where boundaries",()=>{
  const input=`fn 選擇<'a,T,const N: usize>(
      mut 值: &'a [Pair<T, T>; N], f: fn(T, T) -> T,
    ) -> Result<&'a T, E> where T: Copy, E: From<(T,T)> { todo!() }
    fn next() -> bool { true }`;
  const flat=rustTokens(input),g=new Groups(input);
  const fn=functionHeader(flat,0)!,grouped=functionHeader(g.root,0,g)!;
  for(const key of ["params","generics","result","predicates"] as const){
    const parsed=key==="result"?rustTokens(g.render(grouped.result)):grouped[key].map(p=>rustTokens(g.render(p)));
    expect(parsed).toEqual(fn[key]);
  }
  expect(flat[fn.body]).toBe("{");
  expect(g.body(g.root[grouped.body])[0]).toBe("todo");
  expect(parameter(fn.params[0])).toEqual({name:"值",mutable:true,type:rustTokens("&'a [Pair<T,T>;N]")});
  expect(parts(rustTokens("A<{x < y},T>, (X, Y), B"))).toHaveLength(3);
  expect(scalarSignature(flat,0)).toBeUndefined();
  expect(scalarSignature(rustTokens("fn f(mut a:i32,b: &str,) -> () {}"),0)).toEqual({params:["i32","str"],result:"()"});
});

test("private items keep their types and constructors local",()=>{
  const ts=translate(`enum Style { Narrow, Wide }
    struct Stamp;
    struct Data { tag: Style, pub(crate) index: u32 }
    type Slot = u32;
    pub(self) struct Hidden;
    pub fn stamp() -> Stamp { Stamp }`);
  expect(ts).toContain("enum Style");
  expect(ts).toContain("interface Data");
  expect(ts).toContain("type Slot = u32");
  expect(ts).toContain("return new Stamp()");
  expect(ts.match(/^export .*/gm)).toEqual(["export function stamp(): Stamp {"]);
  const program=translate("pub struct Data {pub(crate) n:i32} pub fn read(d:Data)->i32 { d.n } fn main(){}");
  expect(program).toContain("export type Data");
  expect(program).toContain("export function read");
});

test("fields, restricted unit constructors and paths use the defining Rust module",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-private-"));
  try{
    const src=join(dir,"crate"),dest=join(dir,"ts"),path=(file:string)=>join(src,"src",file+".rs");
    const input=`#[path="internal.rs"] mod child;
        pub struct Record { value:u32, pub(super) count:u32, pub(in crate::node) next:u32, pub good:u32 }
        pub(crate) struct Unit;
        pub(self) struct Closed;`;
    await Bun.write(join(src,"Cargo.toml"),'[package]\nname="fixture"\nedition="2024"');
    await Bun.write(path("lib"),"mod node; mod sibling;");
    await Bun.write(path("node"),input);
    await Bun.write(path("internal"),"");
    await Bun.write(path("sibling"),"");
    const index=moduleIndex(src,dest);
    let code:string|undefined;
    function emit(name:string,rs:string){
      const file=path(name),target=index.target(file);
      return translate(rs,target,index.resolver(file,target,()=>code));
    }
    code=emit("node",input);
    expect(code).toContain("export class Unit");
    expect(code).not.toContain("export class Closed");
    const read=(name:string,field:string)=>emit(name,
      "use crate::node::Record; pub fn read(arg: Record)->u32 { arg."+field+" }");
    for(const member of ["value","next","count","good"])expect(read("internal",member)).toContain("return arg."+member);
    for(const member of ["count","good"])expect(read("sibling",member)).toContain("return arg."+member);
    for(const member of ["value","next"])expect(()=>read("sibling",member)).toThrow("私有欄位");
    expect(emit("sibling","use crate::node::Unit; pub fn factory()->Unit{Unit}")).toContain("return new Unit()");
    expect(()=>emit("sibling","use crate::node::Closed; pub fn factory()->Closed{Closed}")).toThrow("不可見");
    expect(()=>emit("node","pub(in crate::sibling) struct Secret;")).toThrow("上層模組");
    expect(()=>emit("node","pub(in node) struct Secret;")).toThrow("可見性");
    expect(()=>emit("lib","pub(super) struct Secret;")).toThrow("可見性");
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("a projected group requires the same bindings, keeps aliases and rejects collisions",()=>{
  const tokens=rustTokens("pub enum Term<T: Context> { Ref(Node<T>), Sym(T::Name) }");
  const input=genericTuple(tokens,2,tokens.indexOf("{"))!;
  function group(names:string,missing=""){
    const source="use crate::{"+names+"};";
    const d:Directives={uses:[],modules:[]};
    readDirective(rustTokens(source),0,d);
    return namedFields(input,{uses:d.uses,source},u=>u.local!==missing);
  }
  const valid=group("Cell as Node, Context")!;
  expect(valid.code).toContain("import type { Cell as Node, Context }");
  expect(valid.code).toContain("Ref: Node<T>");
  expect(valid.source).toStartWith("use crate::{Cell as Node, Context};");
  expect(valid.aliases).toEqual(["export type { Node as Cell };"]);
  expect(group("Node, Context","Node")).toBeUndefined();
  for(const names of ["Node, Context, Extra","Node, *","Node, Node","Context as Node, Context","self as Node, Context"])
    expect(group(names)).toBeUndefined();
});

test("generic records, functions and mixed lifetime arguments survive named and qualified imports",async()=>{
  const input=`
pub struct SearchResults<'a, Document> {
    pub search_term: &'a str,
    pub selected_document: &'a Document,
    pub matching_documents: &'a [Document],
}
pub fn search_results<'a, Document>(
    search_term: &'a str,
    selected_document: &'a Document,
    matching_documents: &'a [Document],
) -> SearchResults<'a, Document> {
    SearchResults { search_term, selected_document, matching_documents }
}
pub fn selected_document<'a, Document>(results: SearchResults<'a, Document>) -> &'a Document {
    results.selected_document
}
pub fn matching_documents<'a, Document>(results: SearchResults<'a, Document>) -> &'a [Document] {
    results.matching_documents
}
pub fn choose_document<Document>(prefer_first: bool, first: Document, second: Document) -> Document {
    if prefer_first { first } else { second }
}
pub fn replace_selection<Document>(selection: &mut Document, replacement: Document) {
    *selection = replacement;
}
`;
  const history=`use crate::data::SearchResults as Results;
    pub struct SearchHistory<'a, Document> {
      pub current_results: Results<'a, Document>,
      pub previous_results: Results<'a, Document>,
    }
    pub fn previous_results<'a, Document>(history: SearchHistory<'a, Document>) -> Results<'a, Document> {
      history.previous_results
    }`;
  const qualified=history.replace("::SearchResults as Results","").replace(/\bResults</g,"data::SearchResults<");
  const free=`use crate::data::SearchResults;
    pub fn round_trip<'a, T>(value: SearchResults<'a, T>) -> SearchResults<'a, T> { value }`;
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-generics-"));
  try{
    const src=join(dir,"crate"),dest=join(dir,"ts"),path=(name:string)=>join(src,"src",name+".rs");
    const files={data:input,history,qualified,free};
    await Bun.write(join(src,"Cargo.toml"),'[package]\nname="fixture"\nedition="2024"');
    await Bun.write(path("lib"),Object.keys(files).map(name=>"mod "+name+";").join("\n"));
    for(const [name,rs] of Object.entries(files))await Bun.write(path(name),rs);
    const index=moduleIndex(src,dest),outputs=new Map<string,string>();
    function emit(name:string,rs:string){
      const file=path(name),target=index.target(file);
      return translate(rs,target,index.resolver(file,target,f=>outputs.get(f),true));
    }
    for(const [name,rs] of Object.entries(files)){
      const file=path(name),ts=emit(name,rs);
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(0.6);
      outputs.set(file,ts);
      await Bun.write(index.target(file),ts);
    }
    const ts=outputs.get(path("data"))!;
    expect(ts).toContain("SearchResults<$a, Document>");
    expect(ts).toContain("matching_documents: ref<readonly Document[], $a>");
    expect(ts).toContain("selection.value = replacement;");
    expect(outputs.get(path("history"))).toContain("Results<$a, Document>");
    expect(outputs.get(path("qualified"))).toContain("data.SearchResults<$a, Document>");
    expect(outputs.get(path("free"))).toContain("SearchResults<$a, T>");
    await index.writePaths(outputs);
    const api=await import(index.target(path("data")));
    const docs=[{name:"貓😸"},{name:"📖"}];
    const view=api.search_results("貓",docs[0],docs);
    expect(api.selected_document(view)).toBe(docs[0]);
    expect(api.matching_documents(view)).toBe(docs);
    const slot={value:docs[0]};
    api.replace_selection(slot,api.choose_document(false,...docs));
    expect(slot.value).toBe(docs[1]);
    expect(api.choose_document(true,1,2)).toBe(1);
    expect((await import(index.target(path("history")))).previous_results({current_results:null,previous_results:view})).toBe(view);
    expect(()=>emit("history",history.replace("Results<'a, Document>","Results<'a, Document, Document>"))).toThrow("泛型參數數量");
    expect(()=>emit("qualified",qualified.replace("SearchResults<'a, Document>","SearchResults<'a,'a,Document>"))).toThrow("結構生命週期");
    expect(()=>emit("free",free.replace("SearchResults<'a, T>","SearchResults<'b, T>"))).toThrow("未宣告的生命週期");
    outputs.set(path("data"),ts.replace("SearchResults<$a, Document>","SearchResults<Document>"));
    expect(()=>emit("history",history)).toThrow("結構生命週期");
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("generic bindings are scoped and unresolved bounds, fields and values are rejected",()=>{
  const source=`pub trait Readable { fn enabled(&self) -> bool; }
    pub fn bounded<T: Readable>(value:T) -> T { value }
    pub fn from_where<T>(value:T) -> T where T: Readable { return value; }
    pub fn 選擇<值>(輸入: 值) -> 值 { 輸入 }
    pub fn combine<T,U>(a:T,b:U) -> (T,U) { (a,b) }
    pub fn set<'a, T>(out: &'a mut T, val:T) -> () { *out = val; }`;
  const ts=translate(source);
  expect(ts.match(/<T extends Readable>/g)).toHaveLength(2);
  expect(ts).toContain("選擇<值>(輸入: 值): 值");
  expect(ts).toContain("return [a, b];");
  expect(ts).toContain("out: mut<T, $a>");
  for(const row of [
    "pub fn f<T,'a>(x:T)->T{x}", "pub fn f<'a,'a,T>(x:T)->T{x}",
    "pub fn f<T,T>(x:T)->T{x}", "pub fn f<T: Missing>(x:T)->T{x}",
    "pub fn f<T>(x:T)->T where U: Missing{x}", "pub fn f<T>(x:T)->T{missing}",
    "pub fn f<T>(x:T)->T{x.unknown}", "pub fn f<T>(x:T)->T{x.method()}",
    "pub fn f<T>(x:T)->T{x} pub fn g<U>(y:T)->T{y}",
    "pub fn f<T,U>(out:&mut T,val:U){*out=val;}", "pub struct Empty<T>{ value:bool }",
    "pub struct R<'a,T>{ x:&'b T }", "pub struct R<'a,T>{ x:T }"
  ])expect(()=>translate(row)).toThrow();
});

test("lexical bindings in generic functions use the initializer's scope and preserve tuple shapes",async()=>{
  const input=`pub struct Selection<Document> {
    pub current: Document,
    pub available: bool,
}
pub fn choose_document<Document>(selection: Selection<Document>, fallback: Document) -> Document {
    // 優先使用已選文件 🐈
    let selected: Document = selection.current;
    let mut value = fallback;
    if selection.available {
        let candidate = selected;
        value = candidate;
    }
    value
}
pub fn replace_document<Document>(out: &mut Document, selection: (Document, bool), fallback: Document) {
    let (chosen, ready) = selection;
    if !ready { *out = fallback; return; }
    *out = chosen;
}
pub fn swap_documents<Document, Page>(current: Document, previous: Page) -> (Page, Document) {
    let current = (current, previous);
    let (current, previous) = current;
    (previous, current)
}
pub fn 狀態<文件>(內容: 文件, 顯示: bool) -> Selection<文件> {
    let 資料: Selection<文件> = Selection { current: 內容, available: 顯示 };
    資料
}
`;
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-locals-"));
  try{
    const file=join(dir,"locals.ts"),ts=translate(input,file);
    expect(similarity(input,ts)).toBeGreaterThanOrEqual(.6);
    expect(ts).toContain("// 優先使用已選文件 🐈");
    expect(ts).toContain("const [chosen, ready] = selection;");
    expect(ts).toContain("let value = fallback;");
    expect(ts).toContain("const current$1: readonly [Document, Page] = [current, previous];");
    expect(ts).toContain("const 資料: Selection<文件>");
    await Bun.write(file,ts);
    const api=await import(file),chosen={name:"🐈"},other={name:"🐙"},out={value:other};
    expect(api.choose_document(api.狀態(chosen,true),other)).toBe(chosen);
    expect(api.choose_document(api.狀態(chosen,false),other)).toBe(other);
    api.replace_document(out,[chosen,true],other);
    expect(out.value).toBe(chosen);
    api.replace_document(out,[chosen,false],other);
    expect(out.value).toBe(other);
    expect(api.swap_documents("🦀",121)).toEqual([121,"🦀"]);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("generic locals validate scope, type and mutability before emitting JavaScript",()=>{
  expect(translate("fn swap<T,U>(a:(T,U))->(U,T){let (x,y) = a; (y,x)}")).toContain("return [y, x]");
  expect(translate("fn first<T,U>(x:(T,U))->T { let r = x.0; r }")).toContain("const r = x[0]");
  expect(translate("fn set<T>(mut x:T, y:T)->T { x = y; x }")).toContain("x = y;");
  for(const body of [
    "let r = r; r", "let r: U = x; x", "let r: Missing = x; r",
    "let r = x; r = x; r", "let mut r = x; r = y; r", "x = x; x",
    "if b { let v = x; } v", "if b { x }", "let (v,w) = x; v",
    "let (v,v) = (x,y); v", "let (v,) = (x,y); v", "let r = (x,y); r.2",
    "let a = x", "let x = x; x;", "if b { let z = x; z } else { z }",
  ])expect(()=>translate("pub fn bad<T,U>(x:T,y:U,b:bool)->T{"+body+"}")).toThrow();
});

test("unit, grouping, singleton and nested tuples keep their distinct types and values",async()=>{
  const input=`
    pub type Ignored = Option<()>;
    pub type Row<T> = (T,);
    pub type Cell<T> = (T);
    pub fn grouped<T>(x:T)->(T){(x)}
    pub fn nested<T,U>(x:T,y:U)->((T,), ((), U)) { ((x,), ((), y)) }
    pub fn done<T>(x:T)->(){ () }
  `;
  const ts=translate(input);
  expect(ts).toContain("Ignored = Option<undefined>");
  expect(ts).toContain("Row<T> = readonly [T]");
  expect(ts).toContain("Cell<T> = T");
  expect(ts).toContain("readonly [readonly [T], readonly [undefined, U]]");
  const tmp=mkdtempSync(join(tmpdir(),"rc2ts-tuples-"));
  try{
    const path=join(tmp,"lib.ts");
    await Bun.write(path,ts);
    const lib=await import(path);
    expect(lib.grouped("🪴")).toBe("🪴");
    expect(lib.nested("葉子🍃",4)).toEqual([["葉子🍃"],[undefined,4]]);
    expect(lib.done(42)).toBeUndefined();
  }finally{rmSync(tmp,{recursive:true,force:true});}
  for(const bad of ["(x)","()","(x,x)","(x,,)"])
    expect(()=>translate("pub fn single<T>(x:T)->(T,){"+bad+"}")).toThrow();
});

test("fixed lengths survive nesting and references without treating unsized values as arrays",()=>{
  const ts=translate(`
    pub type Empty<T> = [T; 0];
    pub type Grid<T> = [[T; 0x10]; 2usize];
    pub type Block<'a,T> = &'a [(T, ()); 3];
    pub type Words<'a> = &'a [(&'a str, i32)];
    pub struct Data { source: [u8; 1_024], index: (i32, i16) }
    pub fn same<T>(data:[T; 3]) -> [T;3] { data }
  `);
  expect(ts).toContain("Empty<T> = Fixed<T, 0>");
  expect(ts).toContain("Grid<T> = Fixed<Fixed<T, 0x10>, 2>");
  expect(ts).toContain("Block<$a, T> = ref<Fixed<readonly [T, undefined], 3>, $a>");
  expect(ts).toContain("Words<$a> = ref<readonly (readonly [str<$a>, i32])[], $a>");
  expect(ts).toContain("source: Fixed<u8, 1_024>");
  expect(ts).toContain("index: readonly [i32, i16]");
  expect(ts).toContain("same<T>(data: Fixed<T, 3>): Fixed<T, 3>");
  for(const type of ["[T]","[T; 3u32]","[T; -1]","[T; 1 + 2]","[T; 9007199254740993]","[T; N]","[Missing; 2]"])
    expect(()=>translate("pub type Bad<T> = "+type+";")).toThrow();
  expect(()=>translate("pub type Bad<Fixed> = [Fixed; 2];")).toThrow("衝突");
  expect(()=>translate("pub type Bad<'a,T> = &'b [T; 1];")).toThrow("生命週期");
});

test.skipIf(!existsSync("../rust/library/std/src/prelude/mod.rs"))("boxed slices require the standard Box in the current prelude",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-boxed-"));
  try{
    const src=join(dir,"crate"),dest=join(dir,"ts"),file=join(src,"src/lib.rs");
    await Bun.write(join(src,"Cargo.toml"),'[package]\nname="fixture"\nedition="2024"');
    const source="pub type Collection<T> = Box<[(T,())]>;";
    await Bun.write(file,source);
    const index=moduleIndex(src,dest,hostCfg(),new Map(),"../rust/library"),target=index.target(file);
    const emit=(rs:string)=>translate(rs,target,index.resolver(file,target,()=>undefined,true));
    expect(emit(source)).toContain("Collection<T> = Box<readonly (readonly [T, undefined])[]>");
    expect(()=>emit(source.replace("<T>","<Box,T>"))).toThrow();
    expect(()=>emit("pub struct Box; "+source)).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("metadata stays inert, while active procedural and ABI attributes cannot silently disappear",()=>{
  const source=`#![feature(rustc_private)]
    #[doc="指引📒\u2028globalThis.unexpected()"]
    #[allow(unused_parens,clippy::type_complexity,reason="測試")]
    #[cfg_attr(all(), inline(always), must_use="🦀")]
    pub fn select_result<T>(preferred: bool, primary: T, alternate: T) -> T {
      if preferred { primary } else { alternate }
    }`;
  const ts=translate(source);
  expect(similarity(source,ts)).toBeGreaterThanOrEqual(0.6);
  expect(ts).toContain('// #[doc="指引📒\\u{2028}globalThis.unexpected()"]');
  expect(ts).toContain('clippy::type_complexity,reason="測試"');
  expect(ts).toContain("// #[inline(always)]");
  expect(ts).toContain('// #[must_use="🦀"]');
  const output=new Bun.Transpiler({loader:"ts"}).transformSync(ts);
  expect(output).not.toContain("unexpected");
  expect(output).toContain("select_result");
  expect(translate('#[rustfmt::skip] pub struct Info { #[doc(hidden)] #[allow(dead_code)] value:u32 }')).toContain("// #[doc(hidden)]");
  for(const attr of ["test","should_panic","track_caller","instrument","tracing::instrument","unsafe(no_mangle)",
                    'doc=include_str!("file")',"allow(not a lint)","inline(maybe)"]){
    for(const name of ["pub fn read() -> bool { true }","fn main(){ let a = [1,2]; }"])
      expect(()=>translate("#["+attr+"] "+name)).toThrow(/屬性|測試|呼叫/);
  }
  expect(()=>translate("#[instrument] use crate::Types;")).toThrow("instrument");
  expect(()=>translate("#![cfg_attr(true,no_std)] pub fn read()->bool{true}")).toThrow("crate 屬性");
});

test("structured programs evaluate cfg before reading fields and attached attributes",()=>{
  const input=`#![feature(rustc_private)]
    #[cfg_attr(target_arch="aarch64",doc="ARM🍋")]
    struct Point {
      #[cfg(target_arch="aarch64")] value:i32,
      #[cfg(not(target_arch="aarch64"))] value:u32,
    }
    #[cfg(any())] #[instrument] fn inactive() { missing!() }
    #[inline(never)] fn main(){
      let point = Point { value: 5 };
      println!("🦀 {}",point.value);
    }`;
  for(const arch of ["arm64","x64"]){
    const resolver:ResolveUse=Object.assign((...args:Parameters<ResolveUse>)=>bootstrapUse(...args),{cfg:hostCfg(arch)});
    const ts=translate(input,"example.ts",resolver);
    expect(ts).toContain("value: "+(arch==="arm64"?"i32":"u32"));
    expect(ts.includes("ARM🍋")).toBe(arch==="arm64");
    expect(ts).not.toContain("inactive");
    expect(ts).toContain("// #[inline(never)]");
    expect(()=>translate(input.replace("cfg(any())","cfg(all())"),"example.ts",resolver)).toThrow("instrument");
    expect(()=>translate("#![cfg(false)] "+input,"example.ts",resolver)).toThrow("cfg 未啟用");
  }
});

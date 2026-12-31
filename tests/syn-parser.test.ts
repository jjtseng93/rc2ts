import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";

const real=(key:string)=>readFileSync(join(import.meta.dir,"../compiler/rustc_index_macros/src",key+".rs"),"utf8");
const parser=real("newtype"),entry=real("lib");
// A registry-shaped declaration fixture keeps these probes independent of
// the host's cargo cache and of any adjacent Rust checkout.
const syntax=`
pub mod parse {
    pub trait Parse: Sized { fn parse(input: ParseStream) -> Result<Self>; }
    pub type ParseStream<'a> = &'a ParseBuffer<'a>;
    pub struct ParseBuffer<'a>(&'a ());
    impl<'a> ParseBuffer<'a> { pub fn parse<T: Parse>(&self)->Result<T>{ T::parse(self) } }
}
pub type Result<T> = core::result::Result<T,Error>;
pub struct Attribute { pub meta:Meta }
impl Attribute {
    pub fn parse_outer(input:ParseStream)->Result<Vec<Self>> { parse_outer(input) }
    pub fn path(&self)->&Path { self.meta.path() }
}
pub enum Meta { Path(Path), List(MetaList), NameValue(MetaNameValue) }
pub struct MetaNameValue { pub path:Path, pub value:Expr }
pub enum Expr { Lit(ExprLit), Call(ExprCall) }
pub enum Lit { Int(LitInt), Str(LitStr) }
pub struct LitStr(String);
pub struct LitInt(String);
pub enum Visibility { Public(Pub), Restricted(VisRestricted), Inherited }
pub use proc_macro2::Ident;
pub fn Ident(marker:TokenMarker)->Ident { match marker {} }
#[macro_export] macro_rules! parse_macro_input {
    ($source:ident as $kind:ty) => {
        match $crate::parse::<$kind>($source) { Ok(value)=>value, Err(e)=>return e.to_compile_error().into() }
    };
}
#[macro_export] macro_rules! braced {
    ($content:ident in $cursor:expr) => {
        match $crate::__private::parse_braces(&$cursor) {
            Ok(group)=>{ $content=group.content;group.token }
            Err(e)=>return Err(e),
        }
    };
}
#[macro_export] macro_rules! Token {
    [struct] => {$crate::token::Struct};
    [const] => {$crate::token::Const};
    [=] => {$crate::token::Eq};
    [;] => {$crate::token::Semi};
}
`;
const quoting=`#[macro_export] macro_rules! quote {
    ($($tt:tt)*)=>{{let mut output=$crate::__private::TokenStream::new();$crate::quote_each_token!{output $($tt)*} output}};
}`;
async function fixture(dir:string,arch:string,source=parser,root=entry,syn=syntax,quote=quoting,mod="newtype"){
  const tree=join(dir,"compiler"),library=join(dir,"library"),out=join(dir,arch);
  const driver=join(tree,"example"),module=join(driver,"src",mod+".rs"),file=join(driver,"src/lib.rs");
  const deps:string[]=[];
  for(const [name,version,code] of [
    ["proc_macro","1.0.0","pub struct TokenStream;"],
    ["proc-macro2","1.0.107","pub struct Ident;pub struct Span;impl Span{pub fn call_site()->Self{Span}}pub struct TokenStream;"],
    ["syn","3.0.10",syn],["quote","1.0.47",quote],
  ]){
    const base=name==="proc_macro"?join(library,name):join(dir,name+"-"+version);
    if(name!=="proc_macro")deps.push(base);
    await Bun.write(join(base,"Cargo.toml"),'[package]\nname="'+name+'"\nversion="'+version+'"\nedition="2024"\n');
    if(name==="syn"){
      const cut=code.indexOf("}\npub type Result");
      await Bun.write(join(base,"src/parse.rs"),code.slice(code.indexOf("{")+1,cut));
      await Bun.write(join(base,"src/lib.rs"),"pub mod parse;"+code.slice(cut+1));
    }else await Bun.write(join(base,"src/lib.rs"),code);
  }
  await Bun.write(join(driver,"Cargo.toml"),'[package]\nname="example"\nversion="0.1.0"\nedition="2024"\n'+
    '[lib]\nproc-macro=true\n[dependencies]\nsyn="3"\nquote="1"\nproc-macro2="1"\n');
  await Bun.write(file,root);
  await Bun.write(module,source);
  const flags=hostCfg(arch,"linux");
  if(arch==="arm64")flags.add("feature=nightly");
  const index=moduleIndex(tree,out,flags,new Map(),library,deps),spec=index.target(module),target=index.target(file);
  const emit=()=>translate(source,spec,index.resolver(module,spec,()=>undefined,true));
  const frontend=(provider?:string)=>translate(root,target,index.resolver(file,target,p=>p===module?provider:undefined,true));
  async function build(){
    const ts=emit(),api=frontend(ts);
    await Bun.write(spec,ts);
    await Bun.write(target,api);
    await index.writePaths(new Map([[module,ts],[file,api]]));
    return {ts,api};
  }
  return {emit,frontend,build,out,spec,target};
}
test("syntax handler and proc_macro entry preserve real quote! tokens",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-syn-input-"));
  try{
    for(const arch of ["arm64","x64"]){
      const f=await fixture(dir,arch),{ts,api}=await f.build();
      expect(similarity(parser,ts)).toBeGreaterThanOrEqual(.6);
      expect(similarity(entry,api)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain(" = quote`");
      expect(api).toContain('from "./newtype"');
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

async function exercise(dir:string,f:Awaited<ReturnType<typeof fixture>>,input:string[],entryName="newtype_index"){
  const {spec,target,out}=f;
  const cfg=join(out,"tsconfig.json"),main=join(out,"probe.ts");
  const source=[
    'import { TokenStream } from "@rc2ts/syn-parse";',
    'import { '+entryName+' } from "./example/src/lib";',
    "function run(input: string) {",
    "    try {",
    "        const value = "+entryName+"(new TokenStream(input));",
    "        console.log(JSON.stringify(String(value)));",
    "    } catch (e) { console.log(JSON.stringify(String(e))); }",
    "}",
    ...input.map(arg=>"run("+JSON.stringify(arg)+");"),""
  ].join("\n");
  await Bun.write(main,source);
  for(const path of [spec,target]){
    const audit=auditProbe(dir,path,cfg);
    expect(audit.causes,audit.log).toBe(0);
  }
  const {probe,causes,log}=buildProbe(dir,main,cfg);
  expect(causes,log).toBe(0);
  const results=[ [process.execPath,"--tsconfig-override="+cfg,main],[probe] ].map(args=>{
    const run=Bun.spawnSync(args,{cwd:out});
    expect(run.exitCode,run.stderr.toString()).toBe(0);
    const lines=run.stdout.toString().trim().split("\n");
    expect(lines.length).toBe(input.length);
    return lines.map(s=>String(JSON.parse(s)));
  });
  expect(results[1]).toEqual(results[0]);
  return results[0];
}
const compact=(s:string)=>rustTokens(s).join("");
test("the executable macro retains doc attributes, grouping, visibility, nested tokens, errors and panic payloads",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-syn-run-"));
  try{
    for(const arch of ["arm64","x64"]){
      const f=await fixture(dir,arch);
      await f.build();
      const source=`/// 索引
        #[custom::max(foo!(1, 2))]
        #[encodable] #[stable_hash] #[orderable] #[default]
        #[gate_rustc_only] #[max=0xff] #[debug_format=r#"節點({})"#]
        pub(in crate::tree) struct 節點 {
          #[cfg(feature="enabled")] const FIRST=1 + 2 * crate::N;
          /* nested /* comment */ ; */ const SECOND=(3+4) as u32;
        }`;
      const [plain,full,duplicate,again,missing,invalid,keyword,trailing,empty,suffix,punctuation]=await exercise(dir,f,[
        "struct Simple {}",source,
        "#[max=3] #[max=7] struct Error {}",
        '#[debug_format="a"] #[debug_format="b"] struct Error {}',
        "#[max=(1)] struct Error {}",
        "pub struct Item {const X=1+;}",
        "struct enum {}",
        "pub struct Item {} trailing",
        "struct",
        "#[max=9usize] #[max=0] struct Word {}",
        "#[trace(a: :b, nested!(#x), r#mod)] pub(crate) struct r#type {const MASK=1<<3;}",
      ]);
      expect(plain).toContain("/// Maximum value the index can take, as a `u32`.");
      for(const literal of ["0..=0xFFFF_FF00","const MAX_AS_U32: u32  = 0xFFFF_FF00;","assert!(value <= 0xFFFF_FF00);",
        "impl ::std::fmt::Debug for Simple",'write!(fmt, \"{}\", self.as_u32())'])
        expect(plain).toContain(literal);
      for(const literal of ["::std::iter::Step for Simple","impl std::default::Default for Simple","::Encodable<E> for Simple",
        "StableHash for Simple"])expect(plain).not.toContain(literal);
      for(const literal of ['#[doc=" 索引"]','#[custom::max(foo!(1,2))]','pub(in crate::tree) struct 節點',
        '#[cfg(feature="enabled")]pub(in crate::tree) const FIRST:節點=節點::from_u32(1+2*crate::N);',
        'const SECOND:節點=節點::from_u32((3+4)as u32);',
        '0..=0xff','write!(fmt,r#"節點({})"#,self.as_u32())','impl std::default::Default for 節點',
        '#[cfg(feature="nightly")]impl ::std::iter::Step for 節點','::Encodable<E> for 節點','StableHash for 節點'])
        expect(compact(full)).toContain(compact(literal));
      expect(full.indexOf("const FIRST")).toBeLessThan(full.indexOf("const SECOND"));
      expect(full).toContain("Step> ::steps_between(");
      expect(compact(full)).not.toContain("#[encodable]");
      expect(duplicate).toBe("Error: Specified multiple max: Lit::Int { token: 3 }");
      expect(again).toBe('Error: Specified multiple debug format options: Lit::Str { token: "a" }');
      expect(missing).toBe("Error: #[max = NUMBER] attribute requires max value");
      for(const text of [invalid,keyword,trailing,empty])expect(text).toStartWith("::core::compile_error!");
      expect(keyword).toContain("expected identifier, found keyword `enum`");
      expect(trailing).toContain("unexpected token");
      expect(empty).toContain("unexpected end of input");
      expect(suffix).toBe("Error: Specified multiple max: Lit::Int { token: 9usize }");
      expect(punctuation).toContain("#[trace(a: :b, nested!(#x), r#mod)]");
      expect(punctuation).toContain("pub(crate) struct r#type");
      expect(punctuation).toContain("r#type::from_u32(1<<3);");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("renaming, changing the branch and moving the impl changes the emitted parser",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-syn-renamed-"));
  try{
    const before=parser.indexOf("struct Newtype"),after=parser.indexOf("impl Parse"),last=parser.indexOf("pub(crate) fn");
    const transformed=(parser.slice(0,before)+parser.slice(last)+parser.slice(after,last)+parser.slice(before,after))
      .replaceAll("Newtype","Compact").replaceAll("newtype","build_tokens")
      .replaceAll("debug_format","label").replaceAll("gate_rustc_only","local_gate")
      .replaceAll("const_attrs","extra").replaceAll("const_val","value_in")
      .replaceAll("max","limit").replaceAll("0xFFFF_FF00","0xF0")
      .replaceAll("ord = true","ord = false").replaceAll("if ord {","if !ord {")
      .replaceAll("#vis const ZERO:",'#vis const LABEL: &str = r#"`${spelling}`"#; #vis const ZERO:');
    const root=entry.replace("mod newtype;","mod ids;").replace("newtype::newtype(input)","ids::build_tokens(input)")
      .replace("newtype_index","make_index");
    const f=await fixture(dir,"arm64",transformed,root,syntax,quoting,"ids");
    const {ts,api}=await f.build();
    expect(ts).toContain("class Compact");
    expect(api).toContain('from "./ids"');
    const [out]=await exercise(dir,f,['#[label="next"] #[orderable] struct Renamed {const B=4;}'],"make_index");
    expect(out).toContain("0..=0xF0");
    expect(out).toContain("impl ::std::iter::Step for Renamed");
    expect(out).toContain('write!(fmt, "next", self.as_u32())');
    expect(out).toContain('const LABEL: &str = r#"`${spelling}`"#;');
    expect(out).toContain('const B: Renamed = Renamed::from_u32(4);');
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);
test("unbound captures, nonstandard contracts and inaccessible providers stop translation",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-syn-negative-"));
  try{
    const base=await fixture(dir,"arm64");
    const ts=base.emit();
    expect(()=>base.frontend()).toThrow();
    expect(()=>base.frontend(ts.replace("export { TokenStream };",""))).toThrow();
    expect(()=>base.frontend(ts.replace("@rc2ts/syn-parse","@other/syn-parse"))).toThrow();
    expect(()=>base.frontend(ts.replace("export function newtype","function newtype"))).toThrow();
    for(const invalid of [
      parser.replace("input: ParseStream<'_>","input: String"),
      parser.replace("attrs.retain","attrs.update"),
      parser.replace("mut attrs","attrs"),
      parser.replace("#(#attrs)*","#(#name)*"),
      parser.replace("#(#attrs)*","#(#missing)*"),
      parser.replace("MAX_AS_U32: u32  = #max","MAX_AS_U32: u32  = #missing"),
      parser.replace("parse_macro_input!(input as Newtype)","parse_macro_input!(input as Absent)"),
      parser.replace("let mut ord = false","let ord = false"),
      parser.replace("input.parse::<Token![struct]>","input.parse::<Token![bogus]>"),
      parser.replace("max.replace","max.insert"),
      parser.replace("Span::call_site()","Span::mixed_site()"),
      parser.replace("lit.lit.clone()","lit.other.clone()"),
      parser.replace("Some(ident)","Some(ident) if true"),
      parser.replace("quote::quote","syn::quote"),
      parser.replace("impl Parse for Newtype","impl OtherParse for Newtype"),
    ]){
      const f=await fixture(dir,"arm64",invalid);
      expect(f.emit).toThrow();
    }
    for(const bad of [
      syntax.replace("fn parse(input: ParseStream) -> Result<Self>","fn parse(input: ParseStream) -> Self"),
      syntax.replace("pub fn parse_outer","pub fn parse_inner"),
      syntax.replace("e.to_compile_error()","e.to_string()"),
      syntax.replace("parse_braces","parse_parentheses"),
      syntax.replace("[const]","[trait]"),
      syntax.replace("pub value:Expr","pub value:Pat"),
    ])expect((await fixture(dir,"arm64",parser,entry,bad)).emit).toThrow();
    expect((await fixture(dir,"arm64",parser,entry,syntax,quoting.replace("quote_each_token","stringify"))).emit).toThrow();
    const hidden=await fixture(dir,"arm64",parser.replace("pub(crate) fn newtype","fn newtype"));
    expect(()=>hidden.frontend(ts)).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

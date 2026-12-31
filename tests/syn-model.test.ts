import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {proc_macro,Span,syn as runtime,TokenStream,u32} from "../src/host-syn-model";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";
import {syntax,quoting} from "./syn-declarations";

const read=(path:string)=>readFileSync(join(import.meta.dir,"../compiler",path),"utf8");
const source=read("rustc_macros/src/symbols.rs");
const tests=read("rustc_macros/src/symbols/tests.rs");
const symbols=read("rustc_span/src/symbol.rs");
const ordered=`pub struct IndexMap<K,V> { keys: Vec<K>, values: Vec<V> }
impl<K,V> IndexMap<K,V> {
 pub fn with_capacity(n:usize)->Self { make(n) }
 pub fn len(&self)->usize { self.keys.len() }
 pub fn insert(&mut self,key:K,value:V)->Option<V> { put(self,key,value) }
 pub fn get<Q>(&self,key:&Q)->Option<&V> { find(self,key) }
}`;
const syn=syntax.replace("[;] =>","[,] => {$crate::token::Comma};\n[:] => {$crate::token::Colon};\n[;] =>")
  .replace("Lit(ExprLit),","Lit(ExprLit), Macro(ExprMacro),")+`
pub mod punctuated;
pub struct Macro { pub path:Path, pub tokens:proc_macro2::TokenStream }
impl Macro { pub fn parse_body<T:Parse>(&self)->Result<T> { parse2(self.tokens.clone()) } }
pub enum Item { Macro(ItemMacro), Fn(ItemFn) }
pub struct ItemMacro { pub mac:Macro }
pub struct File { pub items:Vec<Item> }
pub struct Path { pub segments:Vec<String> }
pub struct Error { pub message:String }
impl Error {
 pub fn new(span:Span,message:impl Display)->Self { make_error(span,message) }
 pub fn new_spanned(tokens:impl ToTokens,message:impl Display)->Self { from_tokens(tokens,message) }
 pub fn to_compile_error(&self)->TokenStream { diagnostic(self) }
}
pub fn parse2<T:parse::Parse>(tokens:proc_macro2::TokenStream)->Result<T> { parse(tokens) }
pub fn parse_file(mut content:&str)->Result<File> { parse_str(content) }
#[macro_export] macro_rules! custom_keyword {
 ($ident:ident)=>{pub struct $ident; $crate::impl_parse_for_custom_keyword!($ident);};
}
#[macro_export] macro_rules! parse_quote {
 ($($tt:tt)*)=>{$crate::__private::parse_quote($crate::__private::quote::quote!($($tt)*))};
}
`;
type Changes={source?:string;suite?:string;data?:string;syn?:string;map?:string;module?:string};
async function fixture(dir:string,arch:string,changes:Changes={}){
  const root=join(dir,"compiler"),lib=join(dir,"library"),out=join(dir,arch);
  const example=join(root,"example"),mod=changes.module??"symbols";
  const file=join(example,"src",mod+".rs"),suite=join(example,"src",mod,"tests.rs");
  const program=changes.source??source,checks=changes.suite??tests;
  const manifest=(name:string,version:string)=>`[package]\nname="${name}"\nversion="${version}"\nedition="2024"\n`;
  const deps:string[]=[];
  for(const [name,version,code] of [
    ["proc_macro","1.0.0",`pub fn is_available()->bool { bridge::client::is_available() }
pub mod tracked { pub fn env_var<K:AsRef<OsStr>+AsRef<str>>(key:K)->Result<String,VarError> { track(key) } }`],
    ["proc-macro2","1.0.107","pub struct Ident;pub struct Span;impl Span{pub fn call_site()->Self{Span}}pub struct TokenStream;"],
    ["quote","1.0.47",quoting],["syn","3.0.10",changes.syn??syn],
    ["indexmap","2.14.2","pub mod map;pub use map::IndexMap;"]
  ]){
    const path=name==="proc_macro"?join(lib,name):join(dir,name+"-"+version);
    if(name!=="proc_macro")deps.push(path);
    await Bun.write(join(path,"Cargo.toml"),manifest(name,version));
    if(name==="indexmap")await Bun.write(join(path,"src/map.rs"),changes.map??ordered);
    if(name==="syn"){
      const at=code.indexOf("}\npub type Result");
      await Bun.write(join(path,"src/parse.rs"),code.slice(code.indexOf("{")+1,at)+"pub use crate::Result;");
      await Bun.write(join(path,"src/punctuated.rs"),`pub struct Punctuated<T,P>(Vec<(T,P)>);
impl<T,P> Punctuated<T,P> { pub fn parse_terminated(input: ParseStream)->Result<Self> { parse_list(input) } }`);
      await Bun.write(join(path,"src/lib.rs"),"pub mod parse;"+code.slice(at+1));
    }else await Bun.write(join(path,"src/lib.rs"),code);
  }
  await Bun.write(join(example,"Cargo.toml"),manifest("example","0.1.0")+
    '[lib]\nproc-macro=true\n[dependencies]\nsyn="3"\nquote="1"\nproc-macro2="1"\nindexmap="2"\n');
  await Bun.write(join(example,"src/lib.rs"),"mod "+mod+";");
  await Bun.write(file,program);
  await Bun.write(suite,checks);
  const data=join(root,"rustc_span");
  await Bun.write(join(data,"Cargo.toml"),manifest("rustc_span","0.1.0"));
  await Bun.write(join(data,"src/lib.rs"),"mod symbol;");
  await Bun.write(join(data,"src/symbol.rs"),changes.data??symbols);
  const index=moduleIndex(root,out,hostCfg(arch,"linux"),undefined,lib,deps,undefined,undefined,undefined,{tests:true});
  const module=index.target(file),testPath=index.target(suite);
  const emit=()=>translate(program,module,index.resolver(file,module,()=>undefined,true));
  const consumer=(provider?:string)=>translate(checks,testPath,index.resolver(suite,testPath,d=>d===file?provider:undefined,true));
  async function build(){
    const ts=emit(),suiteTS=consumer(ts);
    await Bun.write(module,ts);
    await Bun.write(testPath,suiteTS);
    await index.writePaths(new Map([[file,ts],[suite,suiteTS]]));
    return {ts,suiteTS};
  }
  return {emit,consumer,build,out,module,testPath,config:join(out,"tsconfig.json")};
}

test("typed parsing, quote! output and the real symbol macro tests",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-syn-model-"));
  try{
    for(const arch of ["arm64","x64"]){
      const f=await fixture(dir,arch),{ts,suiteTS}=await f.build();
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(similarity(tests,suiteTS)).toBeGreaterThanOrEqual(.6);
      const audit=auditProbe(dir,f.module,f.config);
      expect(audit.causes,audit.log).toBe(0);
      const testAudit=buildProbe(dir,f.testPath,f.config);
      expect(testAudit.causes,testAudit.log).toBe(0);
      for(const args of [[process.execPath,"--tsconfig-override="+f.config,f.testPath],[testAudit.probe]]){
        const run=Bun.spawnSync(args,{cwd:f.out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

type Fixture=Awaited<ReturnType<typeof fixture>>;
async function compare(dir:string,f:Fixture,mod:string,name:string,bodies:string[]){
  const file=join(f.out,"invoke.ts");
  const code=[
    'import {proc_macro,TokenStream} from "@rc2ts/syn-model";',
    'import { '+name+' } from "./example/src/'+mod+'";',
    'function call(body:string){',
    '    const output=proc_macro.invoke('+name+',new TokenStream(body));',
    '    console.log(JSON.stringify(output.toString()));',
    '}',
    ...bodies.map(s=>"call("+JSON.stringify(s)+");"),
    'console.log(proc_macro.is_available(), proc_macro.tracked.dependencies.get("RC2TS_SYN_INPUT"));'
  ].join("\n");
  await Bun.write(file,code);
  const build=buildProbe(dir,file,f.config);
  expect(build.causes,build.log).toBe(0);
  const results=[[process.execPath,"--tsconfig-override="+f.config,file],[build.probe]].map(args=>{
    const run=Bun.spawnSync(args,{cwd:f.out,env:{...process.env,RC2TS_SYN_INPUT:"one",RC2TS_SYN_ABSENT:undefined}});
    expect(run.exitCode,run.stderr.toString()).toBe(0);
    const lines=run.stdout.toString().trim().split("\n");
    expect(lines.pop()).toBe("false one");
    expect(lines).toHaveLength(bodies.length);
    return lines.map(s=>String(JSON.parse(s)));
  });
  expect(results[1]).toEqual(results[0]);
  return results[0];
}
const compact=(s:string)=>rustTokens(s).join("");
test("ordered indexing, tracked environment, escaping, error aggregation and expression boundaries",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-syn-run-"));
  try{
    const f=await fixture(dir,"arm64");
    await f.build();
    const [ordinary,duplicate,absent,bad,first,trailing,invalidKey]=await compare(dir,f,"symbols","symbols",[
      'Keywords{One:"one"} Symbols{bar, Crate:r##"crate"##, λ:"\\u{3bb}", x:env!("RC2TS_SYN_INPUT")}',
      'Keywords{One:"one", Other:"one"} Symbols{one, one}',
      'Keywords{} Symbols{x:env!("RC2TS_SYN_ABSENT")}',
      'Keywords{} Symbols{x:123,y:foo(1,2),z:env!("a",),w:outer::env!("RC2TS_SYN_INPUT")}',
      'Keywords{} Symbols{alpha beta,fn,}',
      'Keywords{} Symbols{} extra',
      'Keywords{Foo} Symbols{}'
    ]);
    const tokens=compact(ordinary);
    expect(tokens).toContain("constSYMBOL_DIGITS_BASE:u32=4u32;");
    expect(tokens).toContain("pubconstPREDEFINED_SYMBOLS_COUNT:u32=66u32;");
    expect(tokens).toContain("pubconstx:Symbol=Symbol::new(0u32);");
    expect(tokens).toContain('Interner::prefill(&["one","bar","crate","λ","0","1",');
    expect(tokens).not.toContain("compile_error!");
    expect(duplicate.match(/compile_error!/g)).toHaveLength(6);
    expect(duplicate.match(/location of previous definition/g)).toHaveLength(3);
    expect(absent).toContain("environment variable not found");
    expect(bad.match(/unsupported expression for symbol value/g)).toHaveLength(4);
    expect(bad).toContain("example/src/symbols.rs");
    expect(bad).not.toContain(dir);
    expect(first).toContain("expected `,`");
    expect(trailing).toContain("unexpected token");
    expect(invalidKey).toContain("expected `:`");
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("scope, declaration order, field types, parser productions and generated algorithms are independently checked",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-syn-mutant-"));
  try{
    const key=source.slice(source.indexOf("impl Parse for Keyword"),source.indexOf("struct Symbol {"));
    const changed=(source.replace(key,"")+"\n"+key)
      .replace("fn symbols(","fn generate(").replaceAll("symbols_with_errors","emit_with_diagnostics")
      .replaceAll("Keywords","EntriesList").replaceAll("Keyword","Entry").replaceAll("Symbols","Names")
      .replaceAll("prefill_ints","dynamic_digits")
      .replaceAll("value_string","decoded").replace("0..=9","0..=5")
      .replace("Symbol `{s}` is duplicated","duplicate `{s}`")
      .replaceAll("pub const #name:","pub(crate) const #name:");
    const suite=tests.replaceAll("symbols_with_errors","emit_with_diagnostics");
    const custom=await fixture(dir,"arm64",{source:changed,suite,module:"syntax_tree"});
    const {ts}=await custom.build();
    expect(ts.indexOf("namespace Entry")).toBeGreaterThan(ts.indexOf("function emit_with_diagnostics"));
    const [output,duplicates]=await compare(dir,custom,"syntax_tree","generate",[
      'EntriesList{First:"one"} Names{aName:env!("RC2TS_SYN_INPUT")}',
      'EntriesList{First:"one",Second:"one"} Names{}'
    ]);
    expect(compact(output)).toContain("pub(crate)constaName:Symbol=Symbol::new(0u32)");
    expect(compact(output)).toContain("constSYMBOL_UPPERCASE_LETTERS_BASE:u32=7u32;");
    expect(duplicates).toContain("duplicate `one`");
    const original=await fixture(dir,"arm64");
    const base=original.emit();
    expect(()=>original.consumer()).toThrow("missing parent implementation");
    expect(()=>original.consumer(base.replace("@rc2ts/syn-model","@invalid/syn-model"))).toThrow();
    expect(()=>original.consumer(base.replace("export function symbols_with_errors","function symbols_with_errors"))).toThrow();
    expect(()=>original.consumer(base.replace("output: TokenStream, errors:","output: string, errors:"))).toThrow();
    expect(()=>original.consumer(base.replace("${keyword_stream}","${sideEffect()}"))).toThrow();
    for(const changes of [
      {map:ordered.replace("fn len(&self)->usize","fn len(&self)->u32")},
      {syn:syn.replace("impl_parse_for_custom_keyword","different_grammar")},
      {syn:syn.replace("pub fn parse2<T:parse::Parse>","pub fn parse2<T>")},
      {source:source.replace("syn::custom_keyword!(Keywords);","syn::custom_keyword!(Other);")},
      {source:source.replace("value: LitStr,","value: String,")},
      {source:source.replace("let mut errors =","let errors =")},
      {source:source.replace("let mut entries =","let entries =")},
      {source:source.replace("#symbol_digits_base","#missing_interpolation")},
      {source:source.replace("impl Parse for Value","impl Parse for Imaginary")},
      {source:source.replace("use indexmap::IndexMap;","struct IndexMap;")},
      {source:source.replace("0..=9","9..0")}
    ]){
      const f=await fixture(dir,"arm64",changes);
      expect(()=>f.emit(),Object.keys(changes).join(",")).toThrow();
    }
    for(const changes of [
      {data:"symbols! { unclosed"},
      {suite:tests.replace("static SYMBOL_RS_FILE","static mut SYMBOL_RS_FILE")},
      {suite:tests.replace("syn::Item::Macro(m)","syn::Item::Fn(m)")},
      {suite:tests.replace("syn::parse2::<syn::File>","syn::parse2::<syn::Item>")}
    ]){
      const f=await fixture(dir,"arm64",changes);
      expect(()=>f.consumer(f.emit())).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("byte spans, nested tracked invocations, malformed generated Rust and unrelated exceptions",()=>{
  const text='/* 😀 */ λ café';
  const input=new TokenStream(text,new Span(9,9+Buffer.byteLength(text)));
  const pair=runtime.parse2(input,p=>[p.ident().span(),p.ident().span()]);
  if(!pair.ok)throw Error(pair.error.message);
  const [first,second]=pair.value;
  const pos=9+Buffer.byteLength("/* 😀 */ ");
  expect(first).toEqual(new Span(pos,pos+2));
  expect(second).toEqual(new Span(pos+3,pos+8));
  const diagnostic=runtime.Error.new(second,"second");
  const out=new TokenStream("mod nested {}");
  out.extend([diagnostic.to_compile_error()]);
  const offset=out.source.indexOf("compile_error");
  expect(out.clone().location(offset,offset+13)).toEqual(second);
  expect(runtime.parse_module(out).unwrap().items.nodes.map(i=>i.kind)).toHaveLength(2);
  for(const invalid of ["const : u32 = 1;","mod m { const K:u32 = ; }","impl T { fn f() { a( } }",
    "pub mod broken {} extra","impl T { fn f(a:&[u8]) -> Self { T::make(,) } }","#[doc(123)] pub const Z:u32 = "]){
    expect(()=>runtime.parse_module(new TokenStream(invalid)).unwrap(),invalid).toThrow();
  }
  expect(()=>runtime.parse_file("mod test {}",[[0,1,2,5]]).unwrap()).toThrow();
  const message=Error("foreign error");
  expect(()=>runtime.parse2(input,()=>{throw message;})).toThrow(message);
  expect(proc_macro.is_available()).toBeFalse();
  expect(()=>proc_macro.invoke(stream=>{
    expect(proc_macro.is_available()).toBeTrue();
    proc_macro.invoke(()=>expect(proc_macro.is_available()).toBeTrue(),stream);
    expect(proc_macro.is_available()).toBeTrue();
    throw message;
  },input)).toThrow(message);
  expect(proc_macro.is_available()).toBeFalse();
  expect(u32.try_from(0xffff_ffff).expect("overflow")).toBe(0xffff_ffff);
  expect(()=>u32.try_from(0x1_0000_0000).expect("overflow")).toThrow("overflow");
});

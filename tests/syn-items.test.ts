import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {macro,TokenStream} from "../src/host-syn-items";
import {Span} from "../src/host-syn-stream";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";
import {syntax,quoting} from "./syn-declarations";

const source=readFileSync(join(import.meta.dir,"../compiler/rustc_macros/src/extension.rs"),"utf8");
const syn=syntax.replace("[;] =>",`[trait] => {$crate::token::Trait};
    [impl] => {$crate::token::Impl};
    [;] =>`)+`
pub mod punctuated;
pub mod spanned;
pub struct Generics { pub params:Vec<Param> }
pub struct Path { pub segments:Punctuated<PathSegment,Token![::]>, }
pub struct WhereClause { pub predicates: Vec<WherePredicate> }
pub enum Type { Path(TypePath) }
pub enum ImplItem {
    Const(ImplItemConst), Fn(ImplItemFn), Type(ImplItemType), Macro(ImplItemMacro), Verbatim(TokenStream)
}
pub enum TraitItem {
    Const(TraitItemConst), Fn(TraitItemFn), Type(TraitItemType), Macro(TraitItemMacro), Verbatim(TokenStream)
}
pub struct ImplItemFn { pub attrs:Vec<Attribute>, pub sig:Signature, pub block:Block, }
pub struct ImplItemConst {
    pub attrs:Vec<Attribute>, pub const_token:Token![const], pub ident:Ident, pub generics:Generics,
    pub colon_token:Token![:], pub ty:Type, pub semi_token:Token![;],
}
pub struct ImplItemType {
    pub attrs:Vec<Attribute>, pub type_token:Token![type], pub ident:Ident, pub generics:Generics, pub semi_token:Token![;],
}
pub struct ImplItemMacro { pub attrs:Vec<Attribute>, pub mac:Macro, pub semi_token:Option<Token![;]>, }
pub struct TraitItemFn {
    pub attrs:Vec<Attribute>, pub modifiers:FnModifiers, pub sig:Signature,
    pub default:Option<Block>, pub semi_token:Option<Token![;]>,
}
pub struct TraitItemConst {
    pub attrs:Vec<Attribute>, pub modifiers:ConstModifiers, pub const_token:Token![const],
    pub ident:Ident, pub generics:Generics, pub colon_token:Token![:], pub ty:Type,
    pub default:Option<(Token![=],Expr)>, pub semi_token:Token![;],
}
pub struct TraitItemType {
    pub attrs:Vec<Attribute>, pub modifiers:TypeModifiers, pub type_token:Token![type],
    pub ident:Ident, pub generics:Generics, pub colon_token:Option<Token![:]>,
    pub bounds:Punctuated<TypeParamBound,Token![+]>, pub default:Option<(Token![=],Type)>, pub semi_token:Token![;],
}
pub struct TraitItemMacro { pub attrs:Vec<Attribute>, pub mac:Macro, pub semi_token:Option<Token![;]>, }
pub struct Signature { pub inputs:Punctuated<FnArg,Token![,]>, }
pub enum FnArg { Receiver(Receiver), Typed(PatType) }
pub struct Receiver { pub mutability:Option<Token![mut]>, pub kind:ReceiverKind, }
pub enum ReceiverKind { Value, Reference(Token![&], Option<Lifetime>, Option<Token![mut]>), Typed(Token![:],Box<Type>) }
pub enum Pat { Ident(PatIdent), Wild(PatWild) }
pub struct PatType { pub pat:Box<Pat>, }
pub struct PatIdent {
    pub attrs:Vec<Attribute>, pub by_ref:Option<Token![ref]>, pub mutability:Option<Token![mut]>,
    pub ident:Ident, pub subpat:Option<(Token![@],Box<Pat>)>,
}
`+["Path","Type","Generics","Visibility","WhereClause","ImplItem"].map(name=>
  "impl Parse for "+name+" { fn parse(input:ParseStream)->Result<Self> { read(input) } }").join("\n");
const tokens=`pub struct Ident; pub struct TokenStream; pub struct Span;
impl Ident { pub fn new(string:&str,span:Span)->Self { make_ident(string,span) } }`;
type Changes={program?:string;syn?:string;tokens?:string;version?:string;module?:string};
async function fixture(dir:string,arch:string,changes:Changes={}){
  const root=join(dir,"compiler"),lib=join(dir,"library"),out=join(dir,arch);
  const example=join(root,"example"),mod=changes.module??"api";
  const file=join(example,"src",mod+".rs"),program=changes.program??source;
  const manifest=(name:string,version:string)=>`[package]\nname="${name}"\nversion="${version}"\nedition="2024"\n`;
  const deps:string[]=[];
  for(const [name,version,code] of [
    ["proc_macro","1.0.0","pub struct TokenStream;"],
    ["proc-macro2","1.0.107",changes.tokens??tokens],["quote","1.0.47",quoting],
    ["syn",changes.version??"3.0.10",changes.syn??syn]
  ]){
    const path=name==="proc_macro"?join(lib,name):join(dir,name+"-"+version);
    if(name!=="proc_macro")deps.push(path);
    await Bun.write(join(path,"Cargo.toml"),manifest(name,version));
    if(name==="syn"){
      const at=code.indexOf("}\npub type Result");
      await Bun.write(join(path,"src/parse.rs"),code.slice(code.indexOf("{")+1,at)+"pub use crate::Result;");
      await Bun.write(join(path,"src/punctuated.rs"),`pub struct Punctuated<T,P>(Vec<(T,P)>);
impl<T,P> Punctuated<T,P> {
    pub const fn new()->Self { Self(Vec::new()) }
    pub fn parse_terminated(input:ParseStream)->Result<Self> { read(input) }
}`);
      await Bun.write(join(path,"src/spanned.rs"),"pub trait Spanned { fn span(&self)->Span; }");
      await Bun.write(join(path,"src/lib.rs"),"pub mod parse;"+code.slice(at+1));
    }else await Bun.write(join(path,"src/lib.rs"),code);
  }
  await Bun.write(join(example,"Cargo.toml"),manifest("example","0.1.0")+
    '[lib]\nproc-macro=true\n[dependencies]\nsyn="3"\nquote="1"\nproc-macro2="1"\n');
  await Bun.write(join(example,"src/lib.rs"),"mod "+mod+";");
  await Bun.write(file,program);
  const index=moduleIndex(root,out,hostCfg(arch,"linux"),undefined,lib,deps);
  const module=index.target(file),config=join(out,"tsconfig.json");
  const emit=()=>translate(program,module,index.resolver(file,module,()=>undefined,true));
  async function build(){
    const ts=emit();
    await Bun.write(module,ts);
    await index.writePaths(new Map([[file,ts]]));
    return ts;
  }
  return {emit,build,out,module,mod,config};
}

type Fixture=Awaited<ReturnType<typeof fixture>>;
async function compare(dir:string,f:Fixture,name:string,cases:[string,string][]){
  const file=join(f.out,"invoke.ts");
  const code=[
    'import {TokenStream} from "@rc2ts/syn-items";',
    'import { '+name+' } from "./example/src/'+f.mod+'";',
    'function call(a:string,s:string){',
    '    const output='+name+'(new TokenStream(a),new TokenStream(s));',
    '    console.log(JSON.stringify(output.toString()));',
    '}',
    ...cases.map(([a,b])=>"call("+JSON.stringify(a)+", "+JSON.stringify(b)+");")
  ].join("\n");
  await Bun.write(file,code);
  const build=buildProbe(dir,file,f.config);
  expect(build.causes,build.log).toBe(0);
  const results=[[process.execPath,"--tsconfig-override="+f.config,file],[build.probe]].map(args=>{
    const run=Bun.spawnSync(args,{cwd:f.out});
    expect(run.exitCode,run.stderr.toString()).toBe(0);
    const values=run.stdout.toString().trim().split("\n");
    expect(values).toHaveLength(cases.length);
    return values.map(s=>String(JSON.parse(s)));
  });
  expect(results[1]).toEqual(results[0]);
  return results[0];
}
const compact=(s:string)=>rustTokens(s).join("");
const implementation=`#[allow(dead_code)]
impl<'a, T: Clone> Bag<'a,T> where T: Copy {
    /// café 🥝
    #[inline]
    #[must_use]
    fn first(mut self, ref mut a @ Some(_): V, (x, y): (T,T), _: u8) -> T { self.0.0 }
    fn edit(&'a mut self, #[cfg(test)] mut x: T, y: Vec<Vec<T>>) { m!(a::b, || x); }
    fn boxed(mut self: Box<Self>) {}
    const N: usize = 3 + 1;
    type Iter<U> = Vec<U> where U: Clone;
    invoke! { x }
    make!();
    fn unparsed(arg:T);
}`;
test("real item transformer preserves distinct declaration and implementation tokens",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-syn-items-"));
  try{
    for(const arch of ["arm64","x64"]){
      const f=await fixture(dir,arch),ts=await f.build();
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      const audit=auditProbe(dir,f.module,f.config);
      expect(audit.causes,audit.log).toBe(0);
      const [output,empty,badAttr,badInput,trailing,inner]=await compare(dir,f,"extension",[
        ["pub(crate) trait Api<'a,T>",implementation],["trait Empty","impl X {}"],
        ["pub bogus","also wrong"],["trait D","struct X;"],["trait D","impl X {} extra"],["trait D","impl X { #![allow(test)] }"]
      ]);
      const parts=compact(output).split("impl<'a,T:Clone>");
      expect(parts).toHaveLength(2);
      expect(parts[0]).toBe(compact(`#[allow(dead_code)] pub(crate) trait Api<'a,T> {
        #[doc=" café 🥝"] #[must_use] fn first(self,a:V,__arg2:(T,T),__arg3:u8)->T;
        fn edit(&'a mut self,#[cfg(test)] x:T,y:Vec<Vec<T>>);
        fn boxed(self: Box<Self>);
        const N:usize;
        type Iter<U> where U:Clone;
        invoke!{ x } make!(); fn unparsed(arg:T);
      }`));
      expect(parts[1]).toBe("Api<'a,T>forBag<'a,T>whereT:Copy"+
        compact(implementation.slice(implementation.indexOf("{")).replace("/// café 🥝",'#[doc=" café 🥝"]')));
      expect(output).toContain("Vec < Vec < T > >");
      expect(output).toContain("self . 0 . 0");
      expect(output).toContain("m ! (a::b, || x)");
      expect(compact(empty)).toBe("traitEmpty{}implEmptyforX{}");
      expect(badAttr).toBe('::core::compile_error!{"expected `trait`"}');
      expect(badInput).toContain("expected `impl`");
      expect(trailing).toContain("unexpected token");
      expect(inner).toContain("expected square brackets");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("names, declaration order, filters and rewritten names follow the Rust input",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-syn-variants-"));
  try{
    const helper=source.slice(source.indexOf("fn scrub_attrs"),source.indexOf("/// Scrub arguments"));
    const changed=(source.replace(helper,"")+"\n"+helper)
      .replaceAll("scrub_attrs","select_attrs")
      .replaceAll("scrub_header","trait_signature")
      .replaceAll("ExtensionAttr","Target")
      .replace(/\bImpl\b/g,"Methods")
      .replace("fn extension(","fn expose(")
      .replace('ident == "must_use"','ident == "inline"')
      .replace('__arg{idx}','slot{idx}');
    const f=await fixture(dir,"arm64",{program:changed,module:"expose_api"});
    const code=await f.build();
    expect(code).toContain("export function expose(");
    expect(code).toContain("let ident");
    expect(code).not.toContain("scrub_attrs");
    const [s]=await compare(dir,f,"expose",[["trait Name","impl Y { #[inline] #[must_use] fn fill((a,b): (u8,T)){} }"]]);
    expect(compact(s)).toBe("traitName{#[inline]fnfill(slot0:(u8,T));}implNameforY{#[inline]#[must_use]fnfill((a,b):(u8,T)){}}");
  }finally{rmSync(dir,{recursive:true,force:true});}
},30_000);

test("item API identity, lexical ownership and projected field contracts are mandatory",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-syn-bad-items-"));
  try{
    const changes:Changes[]=[
      {version:"2.0.10"},
      {tokens:tokens.replace("string:&str","string:&u32")},
      {syn:syn.replace("pub sig:Signature, pub block:Block","pub sig:Ident, pub block:Block")},
      {syn:syn.replace("Receiver(Receiver)","Receiver(PatType)")},
      {syn:syn.replace("Verbatim(TokenStream)","Verbatim(String)")},
      {syn:syn.replace("[trait] =>","[wrong] =>")},
      {program:source.replace("use proc_macro2::Ident;","struct Ident;")},
      {program:source.replace("input as Impl","input as Missing")},
      {program:source.replace("trait_ = input.parse()?","trait_ = input.parse::<Type>()?")},
      {program:source.replace("mut sig: Signature","sig: Signature")},
      {program:source.replace("let mut items","let items")},
      {program:source.replace("let headers:","let map = &attrs; let headers:")},
      {program:source.replace("scrub_header(f.sig.clone())","scrub_header(f.sig)")},
      {program:source.replace("attrs: scrub_attrs(&ct.attrs)","attrs: scrub_attrs(&ct.ty)")},
      {program:source.replace("f.block.span()","f.sig.span()")},
      {program:source.replace("arg.by_ref.take()","arg.ident.take()")},
      {program:source.replace("#(#headers)*","#(#missing)*")},
      {program:source.replace("arg.pat.span()","idx.span()")},
      {program:source.replace("mac.mac.clone()","mac.not_a_field.clone()")}
    ];
    for(const [i,change] of changes.entries()){
      const f=await fixture(join(dir,String(i)),"x64",change);
      expect(f.emit,"invalid syntax input "+i).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},30_000);

test("parse boundaries keep input byte spans and propagate unrelated exceptions",()=>{
  const e=macro(parse=>{
    const stream=parse(new TokenStream("λ wrong",new Span(60,83)));
    stream.path();
    stream.token("trait");
    return new TokenStream();
  });
  expect(e.span.start).toBe(63);
  expect(e.span.end).toBe(68);
  expect(()=>macro(parse=>{
    parse(new TokenStream("good")).path();
    throw Error("host failure");
  })).toThrow("host failure");
});

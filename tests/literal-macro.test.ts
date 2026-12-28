import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {resolve,join} from "node:path";
import {TokenStream,Span,parse_macro_input,LitStr} from "../src/host-api";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {literalMacro} from "../src/literal-macro";
import {similarity} from "../src/similarity";
import {buildProbe} from "./native-audit";

const root=resolve(import.meta.dir,".."),base="rustc_macros/src/diagnostics/";
const read=(file:string)=>readFileSync(join(root,"compiler",base+file+".rs"),"utf8");
const main=read("msg_macro"),message=read("message"),error=read("error");

test("single string macro accepts Rust literal spellings and skips only ordinary comments",()=>{
  const span=new Span(7);
  for(const [source,value] of [
    ['// test\n/**/ /***/ /* " /* */ */ r#"🦀"!"#suffix // trailing','🦀"!'],
    ['"Rust\\t\\u{2764}\\u{FE0F}"','Rust\t❤️'],
    ['"a\\\r\n \t b"','ab'],
    ['r""',''],['"\\x00"','\0'],
  ]){
    const lit=parse_macro_input(new TokenStream(source,span),LitStr);
    if(!(lit instanceof LitStr))throw Error(lit.source);
    expect(lit.span()).toBe(span);
    expect(lit.value()).toBe(value);
  }
  for(const src of ['/// hi\n"ok"','"ok" /*! note */','/** doc */ "ok"','"hello",','"1" ident','r#"x"# "y"','b"a"','123']){
    const err=parse_macro_input(new TokenStream(src,span),LitStr);
    if(!(err instanceof TokenStream))throw Error(src);
    expect(err.source.startsWith("::core::compile_error!")).toBe(true);
    expect(err.span).toBe(span);
  }
  for(const bad of ['"\\xFF"','"\\u{d800}"','"a\rb"','/* missing']){
    expect(()=>parse_macro_input(new TokenStream(bad),LitStr)).toThrow(SyntaxError);
  }
  expect(()=>new Span(0)).toThrow(RangeError);
});

test("resolve a single-literal parser and its diagnostics from the actual dependency scopes",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-literal-")),src=join(dir,"src"),lib=join(dir,"library"),out=join(dir,"out");
  const deps:string[]=[];
  const lit="pub struct LitStr{repr:Box<LitRepr>,} impl LitStr{pub fn span(&self)->Span{self.repr.token.span()} "+
    "pub fn value(&self)->String{let repr=self.repr.token.to_string();let (value,_suffix)=value::parse_lit_str(&repr).unwrap();String::from(value)}} "+
    'impl Parse for LitStr{fn parse(input:ParseStream)->Result<Self>{let head=input.fork();match input.parse(){Ok(Lit::Str(lit))=>Ok(lit),_=>Err(head.error("expected string literal")),}}}';
  const rules="#[macro_export] macro_rules! parse_macro_input {($tokenstream:ident as $ty:ty)=>{match $crate::parse::<$ty>($tokenstream){"+
    "$crate::__private::Ok(data)=>data,$crate::__private::Err(err)=>{return $crate::__private::TokenStream::from(err.to_compile_error());}}};}";
  const file=join(src,"derive/src/diagnostics/entry.rs");
  try{
    for(const [name,code,manifest] of [
      ["proc_macro","pub struct TokenStream; pub mod diagnostic {pub struct Diagnostic;pub enum Level{Error} pub trait MultiSpan{}} pub use diagnostic::{Diagnostic,Level,MultiSpan};",""],
      ["quote","#[macro_export] macro_rules! quote { ($($x:tt)*) => {} }",""],
      ["proc-macro2","pub struct TokenStream; pub struct Span;",""],
      ["syn","pub mod lit;pub use lit::LitStr;mod parse_macro_input;",""],
      ["derive","mod diagnostics {mod error;mod message;mod entry;}",'[lib]\nproc-macro=true\n[dependencies]\nsyn="1"\nquote="1"\nproc-macro2="1"\n'],
    ]){
      const path=name==="derive"?join(src,name):name==="proc_macro"?join(lib,name):join(dir,name+"-1.0.0");
      if(path.endsWith("-1.0.0"))deps.push(path);
      await Bun.write(join(path,"Cargo.toml"),'[package]\nname="'+name+'"\nversion="1.0.0"\nedition="2024"\n'+manifest);
      await Bun.write(join(path,"src/lib.rs"),code);
    }
    async function build(source=main,body=message,helper=error,parser=rules,syntax=lit){
      await Bun.write(join(dir,"syn-1.0.0/src/lit.rs"),syntax);
      await Bun.write(join(dir,"syn-1.0.0/src/parse_macro_input.rs"),parser);
      await Bun.write(file,source);
      await Bun.write(join(src,"derive/src/diagnostics/message.rs"),body);
      await Bun.write(join(src,"derive/src/diagnostics/error.rs"),helper);
      const idx=moduleIndex(src,out,hostCfg("arm64"),new Map(),lib,deps);
      const r=idx.resolver(file,idx.target(file),()=>undefined,true);
      return literalMacro(rustTokens(source,true),r.recordIndex!);
    }
    const renamed=main.replaceAll("msg_macro","diagnostic_macro").replaceAll("inline","literal");
    const text=await build(renamed);
    expect(text).toContain("function diagnostic_macro");
    expect(text).toContain("literal.value()");
    expect(similarity(renamed,text!)).toBeGreaterThanOrEqual(.6);
    expect(await build(main.replace(".value()",".to_string()"))).toBeUndefined();
    for(const invalid of [
      ()=>build(main,message.replace("is_uppercase","is_lowercase")),
      ()=>build(main,message.replace("indent % 4","indent % 2")),
      ()=>build(main,message,error.replace("Level::Error","Level::Warning")),
      ()=>build(main,message,error,rules.replace("to_compile_error","display")),
      ()=>build(main,message,error,rules,lit.replace("String::from(value)","String::from(_suffix)")),
    ])await expect(invalid()).rejects.toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("execute the translated literal macro and both diagnostic projections in JIT and Native",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-msg-"));
  try{
    const entry=join(import.meta.dir,"message-macro-aot.ts");
    const text=readFileSync(join(root,"output",base+"msg_macro.ts"),"utf8");
    expect(similarity(main,text)).toBeGreaterThanOrEqual(.6);
    const {probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,"--tsconfig-override=output/tsconfig.json",entry],[probe]]){
      const run=Bun.spawnSync(command,{cwd:root});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

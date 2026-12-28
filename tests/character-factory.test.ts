import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {moduleIndex} from "../src/modules";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {InvalidIdentReason} from "../output/rustc_expand/src/diagnostics";
import {auditProbe,buildProbe} from "./native-audit";

test("a private forwarding module resolves symbol input and character predicates in their source scopes",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-scalar-"));
  try{
    const src=join(dir,"src"),out=join(dir,"out"),file=join(src,"app/src/lib.rs");
    for(const crate of ["app","rustc_span","letters"]){
      const deps=crate==="app"?'[dependencies]\nletters={path="../letters"}\nrustc_span={path="../rustc_span"}\n':"";
      await Bun.write(join(src,crate,"Cargo.toml"),'[package]\nname="'+crate+'"\nedition="2024"\n'+deps);
    }
    await Bun.write(join(src,"rustc_span/src/lib.rs"),"pub mod symbol;");
    const symbol="pub struct Symbol(&'static str); impl Symbol { pub fn as_str(&self) -> &str { self.0 } }";
    const letters="abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_";
    const chars=(s:string)=>[...s].map(c=>"'"+c+"'").join(" | ");
    const predicates=[
      "pub fn valid_start(c: char) -> bool { matches!(c, "+chars(letters)+") }",
      "pub fn valid_next(c: char) -> bool { matches!(c, "+chars(letters+"0123456789")+ ") }",
    ].join("\n");
    const rs=[
      "use rustc_span::symbol::Symbol;",
      "pub(crate) use inner::*;",
      "mod inner {",
      "    use super::*;",
      "    /// 判斷第一個錯誤字元 🦀",
      "    pub(crate) enum ErrorKind { Empty, First { name: Symbol, first: char }, Rest { name: Symbol, bad: char } }",
      "    impl ErrorKind {",
      "        pub(crate) fn inspect(name: Symbol) -> Self {",
      "            let mut iter = name.as_str().chars();",
      "            if let Some(first) = iter.next() {",
      "                if letters::valid_start(first) {",
      '                    let bad = iter.find(|x| !letters::valid_next(*x)).expect("invalid token expected");',
      "                    Self::Rest { name, bad }",
      "                } else { Self::First { name, first } }",
      "            } else { Self::Empty }",
      "        }",
      "    }",
      "}",
    ].join("\n");
    async function build(source=rs,api=predicates,intern=symbol,full=false){
      await Bun.write(join(src,"rustc_span/src/symbol.rs"),intern);
      await Bun.write(join(src,"letters/src/lib.rs"),api);
      await Bun.write(file,source);
      const index=moduleIndex(src,out),target=index.target(file);
      const provider=join(src,"letters/src/lib.rs");
      const load=(file:string)=>full&&file===provider?translate(predicates,index.target(provider)):undefined;
      return translate(source,target,index.resolver(file,target,load,true));
    }
    const ts=await build();
    expect(ts).toContain('"letters/@char"');
    expect(await build(rs,predicates,symbol,true)).toContain('from "letters";');
    await expect(build(rs,predicates.replace("'a'","'茶'"),symbol,true)).rejects.toThrow();
    expect(ts).toContain("/// 判斷第一個錯誤字元 🦀");
    expect(ts).toContain("inspect(name: Symbol): ErrorKindValue");
    expect(ts).toContain("letters.valid_next(bad)");
    for(const text of [
      rs.replace("Self::Empty","Self::Other"),rs.replace("Rest { name, bad }","Rest { name }"),
      rs.replace("valid_start(first)","valid_start(name)"),rs.replace("valid_next","missing"),
      rs.replace("(*x)","(*first)"),rs.replace("Self::First","Other::First"),
      rs.replace("use super::*;","use super::Symbol;"),rs.replace("mod inner","pub mod inner"),
      rs.replace("name.as_str","first.as_str"),rs.replace("iter.find","name.find"),
    ])await expect(build(text)).rejects.toThrow();
    await expect(build(rs,predicates,symbol.replace("as_str","as_other"))).rejects.toThrow();
    for(const api of [
      predicates.replace("pub fn","fn"),predicates.replace("c: char","c: u32"),
      predicates.replace("-> bool","-> u32"),predicates.replace("matches!","missing!"),
    ])await expect(build(rs,api)).rejects.toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("UTF-8 diagnostics preserve empty, malformed, and unexpectedly valid identifiers",()=>{
  const root=resolve(import.meta.dir,".."),dir=mkdtempSync(join(tmpdir(),"rc2ts-char-"));
  try{
    const read=(path:string)=>readFileSync(join(root,path),"utf8");
    const diagnostics="output/rustc_expand/src/diagnostics.ts",api="output/rustc_lexer/src/lib.ts";
    const rs=read("compiler/rustc_lexer/src/lib.rs");
    expect(similarity(read("compiler/rustc_expand/src/diagnostics.rs"),read(diagnostics))).toBeGreaterThanOrEqual(.6);
    expect(read(diagnostics)).toContain('import * as rustc_lexer from "rustc_lexer";');
    expect(similarity(rs,read(api))).toBeGreaterThanOrEqual(.6);
    for(const input of ["valid","_1","世界","a\u0301"])
      expect(()=>InvalidIdentReason.new(input)).toThrow("InvalidIdentReason: cannot find invalid ident reason");
    for(const path of [diagnostics,api]){
      const audit=auditProbe(dir,path);
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry="tests/character-factory-aot.ts",{probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    const expected=["empty","🚀發射 🚀","1a 1","藍天🦀 🦀",". .","Δ_9😀 😀"];
    for(const c of ["_","茶","9","😀"," ","\t","\n","\u200f","\u2028"])
      expected.push([c.codePointAt(0),/^[_\p{XID_Start}]$/u.test(c),/^\p{XID_Continue}$/u.test(c),
        /^\p{Pattern_White_Space}$/u.test(c),c===" "||c==="\t"].join(" "));
    for(const cmd of [[process.execPath,entry],[probe]]){
      const run=Bun.spawnSync(cmd,{cwd:root});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString()).toBe(expected.join("\n")+"\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

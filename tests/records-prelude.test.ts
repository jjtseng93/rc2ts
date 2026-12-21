import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";

test("a glob only masks prelude items it can bring into scope",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-prelude-")),root=join(dir,"compiler");
  const src=join(root,"trees/src"),main=join(src,"lib.rs"),consumer=join(src,"consumer.rs");
  try{
    await Bun.write(join(root,"trees/Cargo.toml"),'[package]\nname="trees"\nedition="2021"\n');
    const check=async(text:string,caller="use super::*;")=>{
      await Bun.write(main,text+"\nmod consumer;");
      await Bun.write(consumer,caller);
      const idx=moduleIndex(root,join(dir,"out"));
      return idx.resolver(consumer,idx.target(consumer),()=>undefined,true).recordIndex!().scope;
    };
    const ok=await check("pub use consumer::*; pub struct Label;");
    expect(ok.find(["Label"])?.name).toBe("Label");
    for(const name of ["Option","Some","None","Vec","FnOnce"])expect(ok.prelude(name)).toBe(true);
    const local=await check("struct Option; fn Some(){}");
    expect(local.prelude("Option")).toBe(false);
    expect(local.prelude("Some")).toBe(false);
    expect(local.prelude("None")).toBe(true);
    const privateName=await check("mod inner { struct Option; pub struct Latin; }","use crate::inner::*;");
    expect(privateName.prelude("Option")).toBe(true);
    const alias=await check("mod inner { pub struct Alias; } pub use inner::Alias as Option;");
    expect(alias.prelude("Option")).toBe(false);
    const variants=await check("enum State{None,Other} use State::*;");
    expect(variants.prelude("None")).toBe(false);
    expect(variants.prelude("Some")).toBe(true);
    const reexport=await check("mod inner { pub struct Vec; } pub use inner::*;");
    expect(reexport.prelude("Vec")).toBe(false);
    expect(reexport.prelude("Option")).toBe(true);
    const missing=await check("","use crate::unavailable::*;");
    expect(missing.prelude("Option")).toBe(false);
    expect((await check("pub use crate::unavailable::*;")).prelude("Option")).toBe(false);
    expect((await check("","use crate::unavailable::Vec;")).prelude("Vec")).toBe(false);
    expect((await check("#![no_implicit_prelude]")).prelude("Option")).toBe(false);
    const ambiguous=await check("mod a { pub struct Vec; } mod b { pub struct Vec; }",
      "use crate::a::*;use crate::b::*;");
    expect(ambiguous.prelude("Option")).toBe(true);
    expect(()=>ambiguous.prelude("Vec")).toThrow("萬用匯入名稱衝突");
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("MIR statements import their parent while keeping the standard Option prelude",()=>{
  const root=join(import.meta.dir,"../compiler"),file=join(root,"rustc_middle/src/mir/statement.rs");
  const idx=moduleIndex(root,join(import.meta.dir,"../output"));
  const scope=idx.resolver(file,idx.target(file),()=>undefined,true).recordIndex!().scope;
  expect(scope.prelude("Option")).toBe(true);
  expect(scope.prelude("Some")).toBe(true);
  expect(scope.prelude("None")).toBe(true);
  expect(scope.prelude("StatementKind")).toBe(false);
  expect(scope.prelude("Body")).toBe(false);
},60_000);

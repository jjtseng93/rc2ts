import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {moduleIndex} from "../src/modules";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";

test("unit enum conversion uses the resolved trait result and declared tuple ordinal",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-enum-conversion-"));
  try{
    const input=join(dir,"src"),out=join(dir,"out"),file=join(input,"app/src/case.rs");
    await Bun.write(join(input,"app/Cargo.toml"),'[package]\nname="app"\nedition="2024"');
    const header=[
      "use std::borrow::Cow as Text;",
      "pub mod case;",
      "pub enum Message { Code(i32), Text(Text<'static, str>), }",
      "pub trait Describe { fn label(self) -> Message; }",
    ].join("\n");
    const rs=[
      "use crate::{Describe as Render, Message as Value};",
      "pub enum Direction { West, East }",
      "impl Render for Direction {",
      "    // 保留方向 🌏",
      "    fn label(self) -> Value {",
      "        use std::borrow::Cow;",
      "        match self {",
      '            Self::East => Value::Text(Cow::Borrowed("東🧭")),',
      '            Direction::West => Value::Text(Cow::Borrowed(r#"西"#)),',
      "        }",
      "    }",
      "}",
    ].join("\n");
    async function build(text:string,parent=header){
      await Bun.write(join(input,"app/src/lib.rs"),parent);
      await Bun.write(file,text);
      const idx=moduleIndex(input,out),dest=idx.target(file);
      return translate(text,dest,idx.resolver(file,dest,()=>undefined,true));
    }
    const ts=await build(rs);
    expect(ts).toContain("Text(v1: Cow<string>) { return { v1 }; }");
    expect(ts).toContain("// 保留方向 🌏");
    expect(ts).toContain('case Direction.East: return Value.Text(Cow.Borrowed("東🧭"));');
    expect(ts).toContain('case Direction.West: return Value.Text(Cow.Borrowed("西"));');
    for(const text of [
      rs.replace("Self::East","Direction::West"),rs.replace("West, East","West, East, South"),
      rs.replace("Direction::West","Other::West"),rs.replace("label(","absent("),
      rs.replace("Value::Text","Value::Code"),rs.replace("::Borrowed","::Owned"),
      rs.replace("std::borrow::Cow","crate::Cow"),rs.replace("Value::Text","Value::TextBad"),
      rs+"\npub struct Extra { pub value: Value }",
    ])await expect(build(text)).rejects.toThrow(SyntaxError);
    for(const parent of [
      header.replace("fn label(self)","fn label(&self)"),header.replace("-> Message","-> Other"),
      header.replace("str>","u8>"),header.replace("std::borrow::Cow","crate::Other"),
      header.replace("fn label","fn required(self); fn label"),
    ])await expect(build(rs,parent)).rejects.toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("AST lowering diagnostics retain borrowed values in JIT and Native AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-enum-diagnostic-"));
  try{
    const root=resolve(import.meta.dir,".."),path="rustc_ast_lowering/src/diagnostics";
    const read=(path:string)=>readFileSync(join(root,path),"utf8");
    const file="output/"+path+".ts";
    expect(similarity(read("compiler/"+path+".rs"),read(file))).toBeGreaterThanOrEqual(.6);
    const direct=auditProbe(dir,file);
    expect(direct.causes,direct.log).toBe(0);
    const entry="tests/enum-trait-conversion-aot.ts";
    const {probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const run=Bun.spawnSync(cmd,{cwd:root});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString()).toBe("impl\nmut\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

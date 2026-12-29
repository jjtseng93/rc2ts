import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {Err,Ok,SESSION_GLOBALS} from "../src/compat";
import {deriveRegistration} from "./derivation";
import {auditProbe,buildProbe} from "./native-audit";
import {LintName,Display,IntoDiagArg} from "../output/rustc_lint_defs/src/lint_name";
import {Writer} from "../output/rustc_lint_defs/src/lint_name.api";
import {create_default_session_globals_then} from "../output/rustc_span/src/lib.session-scope";

const compiler=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const record="rustc_lint_defs/src/lint_name",dependency="rustc_error_messages/src/diagnostic_impls";
const file=join(compiler,record+".rs"),source=readFileSync(file,"utf8");
const ts=(id:string)=>readFileSync(join(out,id+".ts"),"utf8");

test("symbol records use the original slice arms, field names, cfg and formatting implementations",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-symbol-name-"));
  try{
    const sys=join(dir,"sys");
    for(const name of ["core","std"])await Bun.write(join(sys,name,"Cargo.toml"),'[package]\nname="'+name+'"\nedition="2024"\n');
    await Bun.write(join(sys,"core/src/lib.rs"),"pub mod fmt {pub trait Display{} pub struct Formatter; pub type Result=();}");
    await Bun.write(join(sys,"std/src/lib.rs"),"pub use core::fmt;");
    for(const arch of ["arm64","x64"]){
      const cfg=hostCfg(arch,"linux"),output=join(dir,arch);
      if(arch==="x64")cfg.delete("debug_assertions");
      const idx=moduleIndex(compiler,output,cfg,await deriveRegistration(dir),sys),target=idx.target(file);
      const run=(text:string)=>translate(text,target,idx.resolver(file,target,dep=>
        dep===join(compiler,dependency+".rs")?ts(dependency):undefined,true));
      const code=run(source);
      expect(ts(record)).toEndWith(code);
      expect(similarity(source,code)).toBeGreaterThanOrEqual(.6);
      for(const comment of source.match(/\/\/[^\n]*/g)??[])expect(code).toContain(comment);
      await idx.writePaths(new Map([[file,code],[join(compiler,dependency+".rs"),ts(dependency)]]));
      expect(readFileSync(join(output,record+".str.ts"),"utf8")).toContain("debug_assertions = "+cfg.has("debug_assertions")+";");
      expect(readFileSync(join(output,record+".api.ts"),"utf8")).toBe(ts(record+".api"));
      expect(run(source.replaceAll("segments","pieces").replaceAll("is(&self","matches(&self")))
        .toContain("pieces.collect()");
      expect(run(source.replaceAll('::")','／")').replaceAll('::",','／",'))).toContain('.push_str("／")');
      for(const [a,b] of [
        ["[] => unreachable!()","[] => unimplemented!()"],["rest @ ..","rest @ [..]"],["for seg in rest","for seg in segments"],
        ["Some(*tool), *lint_name","None, *lint_name"],["to_lowercase();","to_uppercase();"],
        ["self.tool.is_none()","self.tool.is_some()"],["{tool}::","{tool}#"],["to_string().full_string()","full_string()"],
      ]){
        expect(source).toContain(a);
        expect(()=>run(source.replace(a,b)),a).toThrow();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},180000);

test("one split, Unicode lowercase, copy semantics and fallible display of interned tool names",()=>{
  using session=create_default_session_globals_then();
  expect(()=>LintName.new({collect:()=>[]})).toThrow();
  expect(()=>LintName.from_str("")).toThrow("`lint` is empty");
  for(const raw of ["LINT","𠮷🦀","工具::","::𠮷","A::::B","KΣ::İ::A\0𠮷::🦀","CΛIPPY::ΣΟΣ::X"]){
    let calls=0;
    const name=LintName.new({collect(){calls++;return raw.split("::")}});
    expect(calls).toBe(1);
    expect(name).toEqual(LintName.from_str(raw));
    const copy={...name},folded=LintName.to_lowercase(name);
    expect(folded).toEqual({tool:name.tool===null?null:name.tool.toLowerCase(),name:name.name.toLowerCase()});
    expect(name).toEqual(copy);
    expect(LintName.is(name,name.name)).toBe(!raw.includes("::"));
    const out=new Writer();
    expect(Display.fmt(name,out).ok).toBeTrue();
    expect(out.value).toBe(raw);
    const encoded=IntoDiagArg.full_string(name);
    expect(encoded.tag).toBe("Str");
    if(encoded.tag==="Str")expect(encoded.data).toBe(raw);
  }
  expect(SESSION_GLOBALS.get().symbols.has("σοσ::x")).toBeTrue();
  for(const stop of [1,2,3]){
    const seen:string[]=[],error=Error("writer");
    const r=Display.fmt(LintName.from_str("工具::🦀"),{write_str(s){
      seen.push(s);return seen.length===stop?Err(error):Ok(undefined);
    }});
    expect(r).toEqual(Err(error));
    expect(seen).toEqual(["工具","::","🦀"].slice(0,stop));
  }
});

test("iterator lengths and diagnostics run together under JIT and Native",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-symbol-name-aot-"));
  try{
    for(const id of [record,record+".api"]){
      const a=auditProbe(dir,join(out,id+".ts"));
      expect(a.causes,a.log).toBe(0);
    }
    const entry=join(import.meta.dir,"symbol-name-aot.ts"),a=buildProbe(dir,entry);
    expect(a.causes,a.log).toBe(0);
    for(const command of [[process.execPath,entry],[a.probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual(["true Str","false Str","false Str","hellocrate::測試🦀cλippy::mixed::σοσ::i̇"]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

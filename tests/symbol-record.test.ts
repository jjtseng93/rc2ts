import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {Chars,SESSION_GLOBALS} from "../src/compat";
import {deriveRegistration} from "./derivation";
import {auditProbe,buildProbe} from "./native-audit";
import {LintName} from "../output/rustc_lint_defs/src/lint_name.LintName.from_str";
import {is_hexagon_register_span} from "../output/rustc_lint/src/builtin.is_hexagon_register_span";
import {create_default_session_globals_then} from "../output/rustc_span/src/lib.session-scope";
import {parse_lint_with_tool} from "../output/rustc_lint/src/tests";

const compiler=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const suite="rustc_lint/src/tests",record="rustc_lint_defs/src/lint_name",predicate="rustc_lint/src/builtin";
const rs=(id:string)=>readFileSync(join(compiler,id+".rs"),"utf8"),ts=(id:string)=>readFileSync(join(out,id+".ts"),"utf8");

test("symbol assertions resolve a verified derive, session, constructor and text predicate",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-symbol-record-"));
  try{
    const index=moduleIndex(compiler,dir,new Set([...hostCfg(),"test"]),await deriveRegistration(dir));
    const file=join(compiler,suite+".rs"),dest=index.target(file);
    const resolver=index.resolver(file,dest,dep=>dep===join(compiler,"rustc_span/src/edition.rs")?ts("rustc_span/src/edition"):undefined,true);
    const source=rs(suite),run=(s:string)=>translate(s,dest,resolver),code=run(source);
    expect(ts(suite)).toEndWith(code);expect(similarity(source,code)).toBeGreaterThanOrEqual(.6);
    for(const comment of source.match(/\/\/[^\n]*/g)??[])expect(code).toContain(comment);
    expect(run(source.replaceAll("parse_lint_no_tool","testing_name").replaceAll('"foo"','"用戶🦀"'))).toContain('LintName.from_str("用戶🦀")');
    for(const [from,to] of [
      ["LintName::from_str","LintName::to_lowercase"],["sym::clippy","sym::unknown_name999"],
      ["tool: None","tool: 0"],["Symbol::intern","Symbol::new"],["assert!(is_hexagon","assert!(other_hexagon"],
    ]){
      expect(source).toContain(from);
      expect(()=>run(source.replace(from,to)),to).toThrow();
    }
    const name=rs(record),check=rs(predicate);
    const projected="use rustc_span::{Symbol,sym};"+name.match(/pub struct LintName \{[\s\S]*?\n\}/)![0]+
      "impl LintName {"+name.match(/pub fn from_str[\s\S]*?\n    \}/)![0]+"}";
    const tested=check.match(/pub fn is_hexagon_register_span\([\s\S]*?\n\}/)![0]+
      check.match(/fn is_hexagon_register_span_impl\([\s\S]*?\n\}/)![0];
    expect(similarity(projected,ts(record+".LintName.from_str"))).toBeGreaterThanOrEqual(.6);
    expect(similarity(tested,ts(predicate+".is_hexagon_register_span"))).toBeGreaterThanOrEqual(.6);
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("UTF-8 and empty split fields, default session unwind and lazy ASCII prefix",()=>{
  expect(SESSION_GLOBALS.is_set()).toBe(false);
  parse_lint_with_tool();
  expect(SESSION_GLOBALS.is_set()).toBe(false);
  {
    using session=create_default_session_globals_then();
    expect(LintName.from_str("👑::綠::字")).toEqual({tool:"👑",name:"綠::字"});
    expect(LintName.from_str("::尾")).toEqual({tool:"",name:"尾"});
    expect(LintName.from_str("首::")).toEqual({tool:"首",name:""});
    expect(LintName.from_str("🦀")).toEqual({tool:null,name:"🦀"});
    expect(()=>LintName.from_str("")).toThrow("`lint` is empty");
    expect(SESSION_GLOBALS.get().symbols.has("綠::字")).toBeTrue();
  }
  const c=new Chars("𠮷🦀x尾");
  const pending=c.take_while(ch=>ch!=="x");
  expect(c.utf16_offset()).toBe(0);
  expect(pending.collect()).toBe("𠮷🦀");
  expect(c.next()).toBe("尾");
  for(const text of ["🦀1:4","r1:🦀","r１:1","r1:２","r2:","r1x:2","r1🦀:2"])expect(is_hexagon_register_span(text)).toBeFalse();
  for(const text of ["v1:4🦀","P2:123:🦀","r12:98.w"])expect(is_hexagon_register_span(text)).toBeTrue();
});

test("run all translated symbol and text tests under JIT and native AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-strings-"));
  try{
    for(const file of [suite,predicate+".is_hexagon_register_span",record+".LintName.from_str",record+".str"]){
      const audit=auditProbe(dir,join(out,file+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"symbol-record-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual(["工具🦀 名字::𠮷","true false"]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";

const root=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_builtin_macros/src/contracts";
test("attribute token injection checks keyword, spacing, scan and callback inputs",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-attr-stream-"));
  try{
    const index=moduleIndex(root,dir,hostCfg());
    const file=join(root,rel+".rs"),source=readFileSync(file,"utf8"),dest=index.target(file);
    const run=(s:string)=>translate(s,dest,index.resolver(file,dest,()=>undefined,true));
    const ts=run(source);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    const other=source.replaceAll("ExpandRequires","Before").replaceAll("ExpandEnsures","After")
      .replaceAll("expand_contract_clause","insert_clause").replaceAll("Spacing::JointHidden","Spacing::Alone")
      .replace("contract annotations can only be used on functions","@舊語法 🦀")
      .replace("use rustc_span::symbol::{Ident, Symbol, kw};","use rustc_span::symbol::Ident; use rustc_span::symbol::{kw, Symbol};");
    const edited=run(other);
    expect(edited).toContain("class Before implements AttrProcMacro");
    expect(edited).toContain("class After implements AttrProcMacro");
    expect(edited).toContain("function insert_clause_tts(");
    expect(edited).toContain("DelimSpacing.new(Spacing.Alone, Spacing.Alone)");
    expect(edited).toContain("舊語法 🦀");
    for(const [before,after] of [
      ["kw::Where","kw::NoSuchKeyword"],["kw::ContractRequires","kw::BadKeyword"],
      ["Spacing::JointHidden","Spacing::Invalid"],["token::Delimiter::Brace","token::Delimiter::Bracket"],
      ["cursor.next()","cursor.peek()"],["inject(&mut new_tts)?","inject(&mut new_tts)"],
      ["with_def_site_ctxt","with_call_site_ctxt"],["Token::from_ast_ident","Token::new"],
      ["is_ident_named","is_keyword"],["return Ok(annotated)","return Ok(annotation)"],
      ["AttrProcMacro for ExpandEnsures","AttrProcMacro for ExpandRequires"],
      ["token::Token::from_ast_ident","token::Token::unknown"],["{example}","{unbound}"]
    ]){
      expect(source).toContain(before);expect(()=>run(source.replace(before,after)),after).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("real lexer streams preserve contract spacing, hygiene and diagnostic paths under JIT and Native AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-attr-stream-consumer-"));
  try{
    for(const file of [rel,rel+".imports","rustc_span/src/symbol.partial","rustc_ast/src/token.partial"]){
      const audit=auditProbe(dir,join(out,file+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"attr-stream-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual([
        "contract_requires 55 2 false",
        "contract_ensures 55 2 true",
        "4 `ensures` attribute requires an argument, e.g., `#[ensures(|result: &T| condition)]`",
        "true",
        "4 `requires` attribute requires an argument, e.g., `#[requires(condition)]`",
        "true",
        "4 contract annotations can only be used on functions",
        "4 contract annotations are not yet supported on async or gen functions",
        "4 contract annotations are not yet supported on async or gen functions",
        "4 contract annotations is only supported in functions with bodies",
        "4 contract annotations is only supported in functions with bodies",
        "4 contract annotations is only supported in functions with bodies",
        "fn true true",
        "_ false false",
        "self false false",
        "單字🦀 false false"
      ]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

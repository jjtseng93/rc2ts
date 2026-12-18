import {expect,test} from "bun:test";
import {macroRulesFragment} from "../src/macro-rules-fragment";
import {DUMMY_NODE_ID} from "../src/ast";
import {CompilerInput,Session,StripTokens,new_parser_from_source_str} from "../src/interface";
import {Edition,span} from "../src/rules";
import {compile_declarative_macro} from "../output/rustc_expand/src/mbe/macro_rules.partial";

function compile(rules:string,macro_rules=true){
  const input="測試 {"+rules+"}";
  const sess=new Session({input:CompilerInput.Str("test",input)});
  const p=new_parser_from_source_str(sess.psess,"test",input,StripTokens.Nothing);
  const ident=p.parse_ident(),body=p.parse_delim_args();
  return compile_declarative_macro(sess,null,{body,macro_rules,eii_declaration:null},ident,span(body.dspan),DUMMY_NODE_ID,Edition.Edition2024);
}

test("macro compiler follows upstream diagnostics",async()=>{
  const {target,ts}=await macroRulesFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const input=await Bun.file("compiler/rustc_expand/src/mbe/macro_rules.rs").text();
  const changed=await macroRulesFragment(input.replace("expected right-hand side of macro rule","missing right-hand side of macro rule"));
  expect(changed.ts).toContain("missing right-hand side of macro rule");
});

test("compile ordered function rules and preserve byte spans",()=>{
  const result=compile('()=>{"🙂"}; ($($名:tt)*)=>{$($名)*}');
  expect(result.name.name).toBe("測試");
  expect(result.rules.map(r=>r.lhs.len())).toEqual([1,4]);
  expect(result.rules[0].lhs_span).toEqual({lo:8,hi:10});
  expect(compile("()=>{};").rules.length).toBe(1);
  expect(compile("()=>{},()=>{}",false).rules.length).toBe(2);
});

test("reject incomplete or undelimited rules",()=>{
  expect(()=>compile("")).toThrow("at least one rule");
  expect(()=>compile("()=>")).toThrow("expected right-hand side");
  expect(()=>compile("()=>x")).toThrow("must be delimited");
  for(const bad of ["() {}","x=>{}","()=>{} ()=>{}","()=>{},()=>{}"])expect(()=>compile(bad)).toThrow();
});

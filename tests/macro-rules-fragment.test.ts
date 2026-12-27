import {Token,IdentKind} from "../output/rustc_ast/src/token.partial";
import {expect,test} from "bun:test";
import {macroRulesFragment} from "../src/macro-rules-fragment";
import {DUMMY_NODE_ID} from "../src/ast";
import {CompilerInput,Session,StripTokens,new_parser_from_source_str} from "../src/interface";
import {Edition,span,token} from "../src/rules";
import {compile_declarative_macro} from "../output/rustc_expand/src/mbe/macro_rules.partial";
import {NoopTracker,try_match_macro} from "../output/rustc_expand/src/mbe/macro_rules.partial";
import {CanRetry} from "../src/rules";
import {Quad,Pair} from "../src/stream";
import {literal,token_name_eq} from "../src/matcher";
import {macroParserFragment} from "../src/macro-parser-fragment";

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
  await expect(macroRulesFragment(input.replace("t @ Token { kind: DocComment(..)", "t @ Token { kind: Literal(..)"))).rejects.toThrow();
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

function match(rules:string,input:string,track=new NoopTracker()){
  const def=compile(rules);
  const args="("+input+")";
  const sess=new Session({input:CompilerInput.Str("test",args)});
  const p=new_parser_from_source_str(sess.psess,"test",args,StripTokens.Nothing);
  return try_match_macro(sess.psess,p.parse_delim_args().tokens,def.rules,track);
}
function success(rules:string,input:string){
  const result=match(rules,input);
  if(typeof result==="number")throw Error("expected match");
  return result;
}

test("rule matching uses source jump offsets and tracker recovery mode",async()=>{
  const code=await Bun.file("compiler/rustc_expand/src/mbe/macro_parser.rs").text();
  const changed=await macroParserFragment(code.replace("idx: mp.idx + 2","idx: mp.idx + 3"));
  expect(changed.ts).toContain("new MatcherPos(mp.idx+3, Rc.clone(mp.matches))");
  const input=await Bun.file("compiler/rustc_expand/src/mbe/macro_rules.rs").text();
  const tracker=await macroRulesFragment(input.replace("Recovery::Forbidden","Recovery::Allowed"));
  expect(tracker.ts).toContain("return Recovery.Allowed;");
});

test("rule order, rewind after consuming a prefix, and exact token tree capture",()=>{
  const rules='()=>{}; (a b)=>{}; ($($參數:tt)*)=>{}';
  expect(success(rules,"").i).toBe(0);
  expect(success(rules,"a b").i).toBe(1);
  const hit=success(rules,'a "嗨 👩🏽‍💻" (x,y)');
  expect(hit.i).toBe(2);
  const seq=hit.named_matches.get("參數")?.seq;
  expect(seq?.length).toBe(3);
  const nt=seq?.[1].nt;
  if(!(nt instanceof Pair))throw Error("expected literal");
  expect(literal(nt.first.kind)?.symbol).toBe("嗨 👩🏽‍💻");
  expect(seq?.[2].nt).toBeInstanceOf(Quad);
});

test("separators and nested repetition keep capture groups independent",()=>{
  const rules='($( [ $($x:tt),* ] );+)=>{}';
  const cap=success(rules,'[a,b];[];[c]').named_matches.get("x");
  expect(cap?.seq?.map(group=>group.seq?.length)).toEqual([2,0,1]);
  for(const bad of ["","[a,]","[a];","[a][b]"])expect(match(rules,bad)).toBe(CanRetry.Yes);
  expect(success("($($x:tt)?)=>{}","").named_matches.get("x")?.seq).toEqual([]);
  expect(match("($($x:tt)?)=>{}","a b")).toBe(CanRetry.Yes);
});

test("reject empty repetition and stop on ambiguity before fallback",()=>{
  for(const bad of ["($()*)=>{}","($($($x:tt)*)+)=>{}","([$()?])=>{}","($(/** 測試🦀 */)*)=>{}","($(/// 名字🍓\n/// 🥭\n)+)=>{}"])
    expect(()=>compile(bad)).toThrow("repetition matches empty token tree");
  class Track extends NoopTracker {
    ambiguities=0;
    override ambiguity(){this.ambiguities++;}
  }
  const track=new Track();
  expect(match("($($x:tt)* $y:tt)=>{}; (a)=>{}","a",track)).toBe(CanRetry.Yes);
  expect(track.ambiguities).toBe(1);
});

test("identifier rawness and literal contents affect token matching",()=>{
  const id=(second:IdentKind)=>Token.new({tag:token.Ident,first:"word",second},{lo:1,hi:5});
  expect(token_name_eq(id(IdentKind.Raw),id(IdentKind.Normal))).toBe(false);
  expect(token_name_eq(id(IdentKind.Raw),id(IdentKind.Raw))).toBe(true);
  const rules='(other)=>{};(word)=>{};("a")=>{};("b")=>{}';
  for(const [i,arg] of ['other','word','"a"','"b"'].entries())expect(success(rules,arg).i).toBe(i);
  expect(match(rules,'"c"')).toBe(CanRetry.Yes);
});

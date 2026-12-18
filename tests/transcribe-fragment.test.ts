import {expect,test} from "bun:test";
import {transcribeFragment} from "../src/transcribe-fragment";
import {Session,CompilerInput,StripTokens,new_parser_from_source_str} from "../src/interface";
import {DUMMY_NODE_ID} from "../src/ast";
import {Edition,token} from "../src/quoted";
import {span} from "../src/rules";
import {Pair,Quad} from "../src/stream";
import {literal} from "../src/matcher";
import {Delimiter,TokenStream,Spacing,Transparency} from "../src/transcribe";
import {compile_declarative_macro,try_match_macro,NoopTracker} from "../output/rustc_expand/src/mbe/macro_rules.partial";
import {transcribe} from "../output/rustc_expand/src/mbe/transcribe.partial";
import {hygieneFragment} from "../src/hygiene-fragment";
import {fallback} from "../output/rustc_span/src/hygiene.partial";
import {ExtCtxt} from "../src/expand";
import {expand as expandMacro} from "../output/rustc_expand/src/mbe/macro_rules.partial";

function expand(rules:string,args:string) {
  const input="test {"+rules+"} ("+args+")";
  const sess=new Session({input:CompilerInput.Str("input",input)});
  const p=new_parser_from_source_str(sess.psess,"input",input,StripTokens.Nothing);
  const ident=p.parse_ident(),body=p.parse_delim_args();
  const expander=compile_declarative_macro(sess,null,{body,macro_rules:true,eii_declaration:null},ident,span(body.dspan),DUMMY_NODE_ID,Edition.Edition2024);
  const tokens=p.parse_delim_args().tokens;
  const result=try_match_macro(sess.psess,tokens,expander.rules,new NoopTracker());
  if(typeof result==="number")throw Error("unmatched");
  const rhs=expander.rules[result.i].rhs;
  if(rhs.tag!=="Delimited")throw Error("rhs");
  return transcribe(sess.psess,result.named_matches,rhs.delimited,rhs.dspan,Transparency.SemiOpaque,1);
}
function group(stream:TokenStream,i:number,delim:Delimiter){
  const tree=stream.get(i);
  if(!(tree instanceof Quad))throw Error("group");
  expect(tree.third).toBe(delim);
  return tree.fourth;
}
function leaf(stream:TokenStream,i:number){
  const tree=stream.get(i);
  if(!(tree instanceof Pair))throw Error("leaf");
  return tree.first;
}

test("transcription is regenerated and follows upstream spacing",async()=>{
  const {ts,target}=await transcribeFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const source=await Bun.file("compiler/rustc_expand/src/mbe/transcribe.rs").text();
  const changed=await transcribeFragment(source.replace("spacing.close = Spacing::Alone","spacing.close = Spacing::Joint"));
  expect(changed.ts).toContain("DelimSpacing.new(spacing.open, Spacing.Joint)");
});

test("forward macro preserves the call-site string and nested token trees",async()=>{
  const text=await Bun.file("examples/rules.rs").text();
  const rules=text.slice(text.indexOf("{")+1,text.lastIndexOf("}"));
  const empty=expand(rules,"");
  expect(leaf(empty,0).ident()?.id.name).toBe("emit");
  expect(group(empty,2,Delimiter.Parenthesis).len()).toBe(0);
  const input='"嗨 👩🏽‍💻"';
  const block=group(expand(rules,input+", [a,b]"),0,Delimiter.Brace);
  expect(leaf(block,1).kind).toBe(token.Bang);
  expect(leaf(block,3).kind).toBe(token.Semi);
  const args=group(block,2,Delimiter.Parenthesis);
  const first=leaf(args,0);
  expect(literal(first.kind)?.symbol).toBe("嗨 👩🏽‍💻");
  expect(first.span.hi-first.span.lo).toBe(Buffer.byteLength(input));
  expect(leaf(args,1).kind).toBe(token.Comma);
  expect(group(args,2,Delimiter.Bracket).len()).toBe(3);
});

test("repeat variables in lockstep, inserting only the requested separators",()=>{
  const rules="([$($x:tt)*][$($y:tt)*])=>{$(($x,$y)),*}";
  const result=expand(rules,"[a b][x y]");
  expect(result.len()).toBe(3);
  expect(leaf(result,1).kind).toBe(token.Comma);
  expect(leaf(group(result,2,Delimiter.Parenthesis),2).ident()?.id.name).toBe("y");
  expect(expand(rules,"[][]").is_empty()).toBe(true);
  expect(()=>expand(rules,"[a b][x]")).toThrow("repeats 2 times");
});

test("repeat depth and mismatches follow the declaration",()=>{
  const out=expand("($( [$($i:tt),*] );*)=>{$([$($i),*]);*}","[a,b];[];[c]");
  expect([0,2,4].map(i=>group(out,i,Delimiter.Bracket).len())).toEqual([3,0,1]);
  const bracket=out.get(0);
  if(!(bracket instanceof Quad))throw Error("bracket");
  expect(bracket.second.close).toBe(Spacing.Alone);
  expect(()=>expand("($($x:tt)*)=>{$x}","a")).toThrow("still repeating");
  expect(()=>expand("($($x:tt)*)=>{$($x)+}","")).toThrow("must repeat once");
  expect(()=>expand("($x:tt)=>{$($x)*}","a")).toThrow("no repeating variable");
});

test("empty and unbound macro bodies retain their source behavior",()=>{
  expect(expand("()=>{}","").len()).toBe(0);
  const unbound=expand("()=>{$inner}","");
  expect(leaf(unbound,0).kind).toBe(token.Dollar);
  expect(leaf(unbound,1).ident()?.id.name).toBe("inner");
});

test("Transparency fallback comes from rustc_span",async()=>{
  const {target,ts}=await hygieneFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  expect(fallback(true)).toBe(Transparency.SemiOpaque);
  expect(fallback(false)).toBe(Transparency.Opaque);
  const input=await Bun.file("compiler/rustc_span/src/hygiene.rs").text();
  const changed=await hygieneFragment(input.replace("if macro_rules { Transparency::SemiOpaque }","if macro_rules { Transparency::Transparent }"));
  expect(changed.ts).toContain("macro_rules ? Transparency.Transparent");
});

test("TTMacroExpander returns a fresh parser with the selected arm and call site",()=>{
  const input='m {()=>{}; ($a:tt)=>{emit!($a)}} ("嗨") () (a b)';
  const sess=new Session({input:CompilerInput.Str("input",input)});
  const p=new_parser_from_source_str(sess.psess,"input",input,StripTokens.Nothing);
  const ident=p.parse_ident(),body=p.parse_delim_args();
  const def={body,macro_rules:true,eii_declaration:null};
  const local=compile_declarative_macro(sess,null,def,ident,span(body.dspan),42,Edition.Edition2024);
  const external=compile_declarative_macro(sess,null,def,ident,span(body.dspan),DUMMY_NODE_ID,Edition.Edition2024);
  const cx=new ExtCtxt(sess,{id:1,lint_node_id:3,is_trailing_mac:true});
  const args=p.parse_delim_args(),site=span(args.dspan);
  const result=expandMacro(local,cx,site,args.tokens);
  expect(result.is_local).toBe(true);
  expect(result.macro_ident.name).toBe("m");
  expect(result.site_span).toEqual(site);
  expect(result.lint_node_id).toBe(3);
  expect(result.is_trailing_mac).toBe(true);
  expect(result.matched_rule_bindings).toBe(local.rules[1].lhs);
  expect(result.parser.parse_ident().name).toBe("emit");
  expect(result.parser.token.kind).toBe(token.Bang);
  result.parser.bump();
  expect(literal(leaf(result.parser.parse_delim_args().tokens,0).kind)?.symbol).toBe("嗨");
  expect(result.parser.token.kind).toBe(token.Eof);
  const empty=p.parse_delim_args();
  const first=expandMacro(external,cx,span(empty.dspan),empty.tokens);
  expect(first.is_local).toBe(false);
  expect(first.parser.token.kind).toBe(token.Eof);
  const bad=p.parse_delim_args();
  expect(()=>expandMacro(local,cx,span(bad.dspan),bad.tokens)).toThrow("no matching rule");
  expect(cx.resolver.used).toEqual(new Map([[42,new Set([1])]]));
});

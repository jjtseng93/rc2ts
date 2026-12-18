import {expect,test} from "bun:test";
import {treeFragment} from "../src/tree-fragment";
import {Lexer} from "../output/rustc_parse/src/lexer/tokentrees.partial";
import {Cursor,FrontmatterAllowed} from "../output/rustc_lexer/src/lib.partial";
import {TokenKind as K,Delimiter} from "../output/rustc_ast/src/token.partial";
import {Spacing,type TokenStream} from "../output/rustc_ast/src/tokenstream.partial";
import {ParseSess} from "../src/parse-compat";
import {Pair,Quad} from "../src/stream";

function read(text:string) {
  const lexer=new Lexer(new ParseSess(),0,0,text,Cursor.new(text,FrontmatterAllowed.Yes),null);
  const result=lexer.lex_token_trees(false);
  expect(lexer.diag_info.open_delimiters).toHaveLength(0);
  expect(lexer.token.kind).toBe(K.Eof);
  return result.tts;
}
function group(stream:TokenStream,i:number) {
  const tree=stream.get(i);
  if(!(tree instanceof Quad)) throw Error("expected group");
  return tree;
}
function leaf(stream:TokenStream,i:number) {
  const tree=stream.get(i);
  if(!(tree instanceof Pair)) throw Error("expected leaf");
  return tree;
}

test("tree methods follow Rust spacing and cursor expressions",async()=>{
  const {target,ts}=await treeFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const source=await Bun.file("compiler/rustc_parse/src/lexer/tokentrees.rs").text();
  const changed=await treeFragment(source.replace("Spacing::JointHidden","Spacing::Joint")
    .replace("self.calculate_spacing(&next_tok)","self.calculate_spacing(&self.token)"));
  expect(changed.ts).not.toContain("Spacing.JointHidden");
  expect(changed.ts).toContain("self.calculate_spacing(self.token)");
},20000);

test("hello.rs builds nested token streams with byte spans",async()=>{
  const root=read(await Bun.file("examples/hello.rs").text());
  expect(root.len()).toBe(4);
  const params=group(root,2);
  expect(params.third).toBe(Delimiter.Parenthesis);
  expect(params.fourth.is_empty()).toBe(true);
  const body=group(root,3);
  expect(body.third).toBe(Delimiter.Brace);
  expect(body.first.entire()).toEqual({lo:10,hi:44});
  expect(body.fourth.len()).toBe(4);
  expect(leaf(body.fourth,1).first.kind).toBe(K.Bang);
  const args=group(body.fourth,2);
  expect(args.second.close).toBe(Spacing.Joint);
  const arg=leaf(args.fourth,0);
  expect(arg.first.span).toEqual({lo:25,hi:40});
  expect(arg.first.kind).toMatchObject({tag:K.Literal,value:{symbol:"Hello, world!"}});
});

test("nested groups preserve Unicode and spacing, including EOF",()=>{
  const outer=group(read('[("中👩🏽‍💻")]'),0);
  expect(outer.third).toBe(Delimiter.Bracket);
  expect(outer.second.close).toBe(Spacing.Alone);
  const arg=leaf(group(outer.fourth,0).fourth,0);
  expect(arg.first.span).toEqual({lo:2,hi:22});
  expect(arg.first.kind).toMatchObject({value:{symbol:"中👩🏽‍💻"}});
  expect(read("").is_empty()).toBe(true);
});

test("glue consumes adjacent punctuation only",()=>{
  const t=read("== = = >>=a");
  expect(t.len()).toBe(5);
  expect([0,1,2,3].map(i=>leaf(t,i).first.kind)).toEqual([K.EqEq,K.Eq,K.Eq,K.ShrEq]);
  expect(leaf(t,3).second).toBe(Spacing.JointHidden);
  expect(leaf(t,3).first.span).toEqual({lo:7,hi:10});
  expect(leaf(t,4).second).toBe(Spacing.Alone);
});

test("unmatched, mismatched and missing delimiters reject input",()=>{
  expect(()=>read(")")).toThrow("unexpected closing");
  expect(()=>read("([)]")).toThrow("mismatched");
  expect(()=>read("{(")).toThrow("unclosed");
});

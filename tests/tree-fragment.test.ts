import {expect,test} from "bun:test";
import {treeFragment} from "../src/tree-fragment";
import {Lexer} from "../output/rustc_parse/src/lexer/tokentrees.partial";
import {Cursor,FrontmatterAllowed} from "../output/rustc_lexer/src/lib.partial";
import {TokenKind as K,Delimiter,InvisibleOrigin} from "../output/rustc_ast/src/token.partial";
import {Spacing,TokenStream,TokenCursor,TokenTree,DelimSpacing,DelimSpan} from "../output/rustc_ast/src/tokenstream.partial";
import {ParseSess} from "../src/parse-compat";
import {Pair,Quad,Vec} from "../src/stream";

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

test("comments prevent punctuation glue without changing quoted comment markers",()=>{
  for(const gap of ["/* /* 🦀 */ */","// 中文👩🏽‍💻\n","/**/","////\n"]){
    const tokens=read("+"+gap+'="// /* 你好 */"');
    expect(tokens.len()).toBe(3);
    expect(leaf(tokens,0).first.kind).toBe(K.Plus);
    expect(leaf(tokens,0).second).toBe(Spacing.Alone);
    expect(leaf(tokens,1).first.kind).toBe(K.Eq);
    expect(leaf(tokens,2).first.kind).toMatchObject({value:{symbol:"// /* 你好 */"}});
  }
});

test("hello.rs builds nested token streams with byte spans",async()=>{
  const root=read(await Bun.file("tests/fixtures/hello.rs").text());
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

test("linear cursor restores delimiters, spacing and byte positions",async()=>{
  const text=await Bun.file("tests/fixtures/hello.rs").text();
  const c=TokenCursor.new(read(text));
  const items=[];
  for(let i=0;i<13;i++) {
    const {first:tok,second:space}=c.next_and_bump();
    items.push([text.slice(tok.span.lo,tok.span.hi),c.depth(),space]);
  }
  const {Alone:A,Joint:J,JointHidden:H}=Spacing;
  expect(items).toEqual([
    ["fn",0,A],["main",0,H],["(",1,H],[")",0,A],["{",1,A],["println",1,J],
    ["!",1,H],["(",2,H],['"Hello, world!"',2,H],[")",1,J],[";",1,A],["}",0,A],["",0,A],
  ]);
  expect(c.next_and_bump().first.kind).toBe(K.Eof);
  expect(c.depth()).toBe(0);
});

test("the parent cursor stays just past the current group",()=>{
  const c=TokenCursor.new(read("{[x] y} z"));
  expect(c.parent_delim_and_span()).toBeNull();
  expect(()=>c.clone_enclosing_delim()).toThrow();
  const original=c.look_ahead(1);
  if(!original) throw Error("missing group");
  expect(c.next_and_bump().first.kind).toBe(K.OpenBrace);
  const copy=c.clone_enclosing_delim();
  expect(copy).toEqual(original);
  expect(copy).not.toBe(original);
  expect(c.parent_delim_and_span()?.delim).toBe(Delimiter.Brace);
  const y=c.look_ahead(2);
  expect(c.next_and_bump().first.kind).toBe(K.OpenBracket);
  expect(c.look_ahead_past_close_delim()).toBe(y);
  expect(c.parent_delim_and_span()?.span.entire()).toEqual({lo:1,hi:4});
  c.bump_to_end();
  expect(c.next_and_bump().first.kind).toBe(K.CloseBracket);
  expect(c.look_ahead(1)).toBe(y);
  expect(c.depth()).toBe(1);
  c.bump_to_end();
  expect(c.next_and_bump().first.kind).toBe(K.CloseBrace);
  expect(c.next_and_bump().first.kind).toMatchObject({tag:K.Ident,first:"z"});
});

test("proc macro groups skip both delimiters and preserve the inner stream",()=>{
  const d={tag:Delimiter.Invisible,value:InvisibleOrigin.ProcMacro} as const;
  const inner=read("a >>= 名字");
  const group=TokenTree.Delimited(DelimSpan.dummy(),DelimSpacing.new(Spacing.Alone,Spacing.Alone),d,inner);
  const cursor=TokenCursor.new(TokenStream.new(Vec.of<TokenTree>(group)));
  expect(cursor.next_and_bump().first.kind).toMatchObject({first:"a"});
  expect(cursor.next_and_bump().first.kind).toBe(K.ShrEq);
  expect(cursor.next_and_bump().first.kind).toMatchObject({first:"名字"});
  expect(cursor.next_and_bump().first.kind).toBe(K.Eof);
  expect(cursor.depth()).toBe(0);
});

test("ordinary b and c identifiers survive token cursor traversal",()=>{
  const cursor=TokenCursor.new(read("a >>= b c中文"));
  expect(cursor.next_and_bump().first.kind).toMatchObject({first:"a"});
  expect(cursor.next_and_bump().first.kind).toBe(K.ShrEq);
  expect(cursor.next_and_bump().first.kind).toMatchObject({first:"b"});
  expect(cursor.next_and_bump().first.kind).toMatchObject({first:"c中文"});
  expect(cursor.next_and_bump().first.kind).toBe(K.Eof);
});

import {StripTokens} from "../output/rustc_parse/src/lexer/mod.partial";
import {strip_shebang} from "../output/rustc_lexer/src/lib.partial";
import {lexerEntry} from "../src/lexer-entry";
import {rustTokens} from "../src/rust";

test("shebang length uses UTF-8, preserves attributes and stops before CRLF",()=>{
  for(const ending of ["","\n","\r\n"]) {
    const prefix="#!/bin/測試🙂";
    expect(strip_shebang(prefix+ending)).toBe(Buffer.byteLength(prefix));
  }
  expect(strip_shebang("#!")).toBe(2);
  expect(strip_shebang("#!\r")).toBe(3);
  expect(strip_shebang("#!  [cfg(test)]")).toBeNull();
  expect(strip_shebang(" #!/bin/sh")).toBeNull();
});

test("lexer entry dispatches strip modes and keeps absolute positions",async()=>{
  const prefix="#!/bin/測試🙂\n";
  const read=(mode:StripTokens)=>Lexer.lex_token_trees(new ParseSess(),prefix+"fn",7,null,mode);
  const lo=7+Buffer.byteLength(prefix);
  for(const mode of [StripTokens.Shebang,StripTokens.ShebangAndFrontmatter])
    expect(leaf(read(mode),0).first.span).toEqual({lo,hi:lo+2});
  expect(()=>read(StripTokens.Nothing)).toThrow("unsupported token");
  const raw=Lexer.lex_token_trees(new ParseSess(),"#!/bin/測試\nfn",7,null,StripTokens.Nothing);
  expect(leaf(raw,0).first.kind).toBe(K.Pound);
  const original=await Bun.file("compiler/rustc_parse/src/lexer/mod.rs").text();
  const changed=original.replace("/* is_delimited */ false","/* is_delimited */ true");
  expect(lexerEntry(rustTokens(changed)).method).toContain("lexer.lex_token_trees(true)");
});

import {expect,test} from "bun:test";
import {parseLibraryFragment} from "../src/parse-library-fragment";
import {new_parser_from_file,new_parser_from_source_str,source_str_to_stream} from "../output/rustc_parse/src/lib.partial";
import {StripTokens} from "../output/rustc_parse/src/lexer/mod.partial";
import {TokenKind} from "../output/rustc_ast/src/token.partial";
import {ParseSess} from "../src/parse-compat";
import {Pair} from "../src/stream";

const strip=StripTokens.ShebangAndFrontmatter;

test("parse library regenerates token stripping and source calls",async()=>{
  const {target,ts}=await parseLibraryFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const input=await Bun.file("compiler/rustc_parse/src/lib.rs").text();
  const edited=input.replace("override_span, StripTokens::Shebang)","override_span, StripTokens::Nothing)");
  expect((await parseLibraryFragment(edited)).ts).toContain("override_span, StripTokens.Nothing)");
});

test("file and string parse through the same crate path",async()=>{
  const path="tests/fixtures/hello.rs";
  const disk=await new_parser_from_file(new ParseSess(),path,strip,null);
  const memory=new_parser_from_source_str(new ParseSess(),"<hello>",await Bun.file(path).text(),strip);
  expect(disk.parse_crate_mod()).toEqual(memory.parse_crate_mod());
  expect(disk.token.kind).toBe(TokenKind.Eof);
  await expect(new_parser_from_file(new ParseSess(),"examples/does-not-exist.rs",strip,null)).rejects.toThrow();
  expect(()=>new_parser_from_source_str(new ParseSess(),"bad","fn main() {",strip)).toThrow();
});

test("empty token streams use the end of their own source, even across files",()=>{
  const psess=new ParseSess();
  let start=0;
  for(const [name,source] of [["empty",""],["spaces"," \r\n"],["shebang","#!/bin/中文🙂"]]) {
    const parser=new_parser_from_source_str(psess,name,source,strip);
    const end=start+Buffer.byteLength(source.replaceAll("\r\n","\n"));
    expect(parser.token.kind).toBe(TokenKind.Eof);
    expect(parser.token.span).toEqual({lo:end,hi:end});
    expect(parser.parse_crate_mod().spans.inner_span).toEqual({lo:end,hi:end});
    start=end+1;
  }
  const p=new_parser_from_source_str(psess,"last",'fn 測試() {println!("🙂");}',strip);
  expect(p.token.span).toEqual({lo:start,hi:start+2});
  expect(p.parse_crate_mod().items.length).toBe(1);
});

test("source_str_to_stream forwards the override span",()=>{
  const span={lo:63,hi:69};
  const stream=source_str_to_stream(new ParseSess(),"macro","#!/bin/中文🙂\nfn",span);
  const first=stream.get(0);
  if(!(first instanceof Pair))throw Error("missing token");
  expect(first.first.span).toEqual(span);
});

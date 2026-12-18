import {expect,test} from "bun:test";
import {mbeFragment} from "../src/mbe-fragment";
import {macroParserFragment} from "../src/macro-parser-fragment";
import {TokenTree,KleeneOp,KleeneToken} from "../output/rustc_expand/src/mbe.partial";
import {compute_locs,count_metavar_decls} from "../output/rustc_expand/src/mbe/macro_parser.partial";
import {Token,TokenKind,Ident,DelimSpan,DelimSpacing} from "../src/mbe";
import {Delimiter} from "../output/rustc_ast/src/token.partial";
import {Spacing} from "../output/rustc_ast/src/tokenstream.partial";

const span={lo:1,hi:4};
const dspan=DelimSpan.from_single(span);
function decl(name:string) {
  return TokenTree.MetaVarDecl({span,name:Ident.new(name,span),kind:"tt"});
}
function repetition(tts:TokenTree[],separator:Token|null=null) {
  return TokenTree.Sequence(dspan,{tts,separator,kleene:KleeneToken.new(KleeneOp.ZeroOrMore,span),num_captures:count_metavar_decls(tts)});
}

test("mbe structures and matcher indexing regenerate from rustc",async()=>{
  for(const regenerate of [mbeFragment,macroParserFragment]) {
    const {target,ts}=await regenerate();
    expect(await Bun.file(target).text()).toBe(ts);
  }
  const input=await Bun.file("compiler/rustc_expand/src/mbe/macro_parser.rs").text();
  const modified=await macroParserFragment(input.replace("seq_depth + 1","seq_depth + 2"));
  expect(modified.ts).toContain("next_metavar, seq_depth + 2");
});

test("empty arm and repeated tt matcher have distinct entry positions",()=>{
  expect(compute_locs([]).at(0).tag).toBe("Eof");
  const locs=compute_locs([repetition([decl("arg")])]);
  expect(locs.len()).toBe(4);
  expect(locs.at(0).data).toEqual({op:KleeneOp.ZeroOrMore,num_metavar_decls:1,idx_first_after:3,next_metavar:0,seq_depth:0});
  expect(locs.at(1).data).toMatchObject({bind:{name:"arg"},next_metavar:0,seq_depth:1,kind:"tt"});
  expect(locs.at(2).data).toEqual({op:KleeneOp.ZeroOrMore,idx_first:1});
  expect(locs.at(3).tag).toBe("Eof");
  expect(()=>locs.at(4)).toThrow(RangeError);
});

test("nested groups preserve capture indices, depth, separators and delimiters",()=>{
  const comma=Token.new(TokenKind.Comma,span);
  const inner=repetition([decl("b")],comma);
  const nested=TokenTree.Delimited(dspan,DelimSpacing.new(Spacing.Alone,Spacing.Alone),{
    delim:Delimiter.Bracket,tts:[decl("a"),inner],
  });
  const matcher=[repetition([nested]),decl("c")];
  expect(count_metavar_decls(matcher)).toBe(3);
  const locs=compute_locs(matcher);
  expect(locs.at(0).data).toMatchObject({idx_first_after:9,num_metavar_decls:2});
  expect(locs.at(1).data).toMatchObject({token:{kind:TokenKind.OpenBracket}});
  expect(locs.at(2).data).toMatchObject({next_metavar:0,seq_depth:1});
  expect(locs.at(3).data).toMatchObject({idx_first_after:7,next_metavar:1});
  expect(locs.at(4).data).toMatchObject({next_metavar:1,seq_depth:2});
  expect(locs.at(5).data).toEqual({separator:comma});
  expect(locs.at(6).data).toEqual({idx_first:4});
  expect(locs.at(7).data).toMatchObject({token:{kind:TokenKind.CloseBracket}});
  expect(locs.at(9).data).toMatchObject({next_metavar:2,seq_depth:0});
  expect(locs.at(10).tag).toBe("Eof");
  expect(()=>compute_locs([TokenTree.MetaVar(span,Ident.new("ref",span))])).toThrow();
});

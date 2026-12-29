import {expect,test} from "bun:test";
import {symbolFragment} from "../src/symbol-fragment";
import {ALL_EDITIONS,DEFAULT_EDITION,Edition,LATEST_STABLE_EDITION} from "../output/rustc_span/src/edition";
import {Ident,kw,sym} from "../output/rustc_span/src/symbol.partial";
import {Token,TokenKind as K,IdentKind} from "../output/rustc_ast/src/token.partial";
import {TokenStream,TokenTree} from "../output/rustc_ast/src/tokenstream.partial";
import {Parser,Recovery} from "../output/rustc_parse/src/parser/mod.partial";
import {ParseSess} from "../src/parse-compat";
import {Vec} from "../src/stream";

test("symbol predicates regenerate from upstream and refer to the full enum",async()=>{
  const {target,ts}=await symbolFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  expect(ts).toContain('from "./edition"');
  const src=await Bun.file("compiler/rustc_span/src/symbol.rs").text();
  const changed=await symbolFragment(src.replace("self <= kw::While","self <= kw::Where")
    .replace('Async:              "async"','Async:              "other"'));
  expect(changed.ts).toContain("this.index <= rank(kw.Where)");
  expect(changed.ts).toContain('Async: "other"');
},20000);

test("edition-specific words, reserved ranges and path exceptions",()=>{
  expect(DEFAULT_EDITION).toBe(Edition.Edition2015);
  expect(LATEST_STABLE_EDITION).toBe(Edition.Edition2024);
  for(const edition of ALL_EDITIONS) {
    const id=(name:string)=>Ident.new(name,{lo:0,hi:1,edition});
    for(const name of ["async","await","dyn","try"])
      expect(id(name).is_reserved()).toBe(edition>=Edition.Edition2018);
    expect(id("gen").is_reserved()).toBe(edition>=Edition.Edition2024);
    for(const name of ["as","while","abstract","yield","_"]) expect(id(name).is_reserved()).toBe(true);
    for(const name of ["auto","名字","constructor","__proto__","yeet","main","println"])
      expect(id(name).is_reserved()).toBe(false);
    for(const name of ["super","self","Self","crate",kw.PathRoot,kw.DollarCrate])
      expect(id(name).is_path_segment_keyword()).toBe(true);
    expect(id("_").is_path_segment_keyword()).toBe(false);
    expect(id("fn").is_used_keyword()).toBe(true);
    expect(id("abstract").is_unused_keyword()).toBe(true);
  }
  expect(()=>Ident.new("",{lo:0,hi:0})).toThrow();
});

function parser(name:string,kind:IdentKind,edition=DEFAULT_EDITION) {
  const span={lo:0,hi:new TextEncoder().encode(name).length,edition};
  const tokens=Vec.new<TokenTree>();
  tokens.push(TokenTree.token_alone({tag:K.Ident,first:name,second:kind},span));
  tokens.push(TokenTree.token_alone(K.Bang,{lo:span.hi,hi:span.hi+1}));
  return Parser.new(new ParseSess(),TokenStream.new(tokens),null);
}

test("parse_ident handles normal, raw and forced identifiers and records recovered errors",()=>{
  const p=parser("名字",IdentKind.Normal);
  expect(p.parse_ident().span).toEqual({lo:0,hi:6,edition:DEFAULT_EDITION});
  expect(p.token.kind).toBe(K.Bang);
  expect(()=>p.parse_ident()).toThrow(SyntaxError);
  expect(p.num_bump_calls).toBe(1);
  const raw=parser("fn",IdentKind.Raw);
  expect(raw.token.is_reserved_ident()).toBe(false);
  expect(raw.parse_ident().name).toBe("fn");
  expect(raw.psess.diagnostics).toHaveLength(0);
  const forced=parser("ordinary",IdentKind.ForcedKeyword);
  expect(()=>forced.parse_ident()).toThrow(SyntaxError);
  expect(forced.num_bump_calls).toBe(0);
  const normal=parser("fn",IdentKind.Normal);
  expect(normal.parse_ident().name).toBe("fn");
  expect(normal.psess.diagnostics[0]).toBeInstanceOf(SyntaxError);
  expect(normal.token.kind).toBe(K.Bang);
  const strict=parser("gen",IdentKind.Normal,Edition.Edition2024);
  strict.recovery=Recovery.Forbidden;
  expect(()=>strict.parse_ident()).toThrow(SyntaxError);
  expect(strict.num_bump_calls).toBe(0);
  expect(parser("gen",IdentKind.Normal).parse_ident_common(false).name).toBe("gen");
  const root=Token.new({tag:K.Ident,first:kw.PathRoot,second:IdentKind.Normal},{lo:0,hi:0});
  expect(root.is_special_ident()).toBe(true);
  expect(root.is_path_segment_keyword()).toBe(true);
});

test("configuration names keep their own symbol and dummy span",()=>{
  for(const word of [sym.cfg,sym.cfg_select,"測試🦀"]){
    const id=Ident.with_dummy_span(word);
    expect(id.name).toBe(word);
    expect(id.span).toEqual({lo:0,hi:0});
  }
  expect(()=>Ident.with_dummy_span(sym.empty)).toThrow();
});

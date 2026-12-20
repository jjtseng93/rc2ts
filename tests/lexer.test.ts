import { expect, test } from "bun:test";
import { translate } from "../src/translate";
import { moduleIndex } from "../src/modules";
import { similarity } from "../src/similarity";

test("rustc_lexer whitespace predicates from upstream source", async () => {
  const source = await Bun.file(import.meta.dir + "/../compiler/rustc_lexer/src/lib.rs").text();
  const start = source.indexOf("pub fn is_whitespace(");
  const end = source.indexOf("pub fn is_id_start(");
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);
  const rs = source.slice(start, source.lastIndexOf("\n}", end) + 2);
  const ts = translate(rs);
  expect(similarity(rs, ts)).toBeGreaterThanOrEqual(0.6);
  const js = new Bun.Transpiler({ loader: "ts" }).transformSync(ts);
  const lexer = await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));
  for (const c of "\n\r\v\f\u0085\u2028\u2029\u200e\u200f\t \u00a0中f") {
    expect(lexer.is_whitespace(c)).toBe(/\p{Pattern_White_Space}/u.test(c));
    expect(lexer.is_horizontal_whitespace(c)).toBe(c === " " || c === "\t");
  }
});

test("XID calls use the shared Bun implementation", async () => {
  const source = await Bun.file(import.meta.dir + "/../compiler/rustc_lexer/src/lib.rs").text();
  const rs = source.slice(source.indexOf("pub fn is_whitespace("),
    source.lastIndexOf("\n}", source.indexOf("pub fn is_ident(")) + 2);
  const ts = translate(rs, import.meta.dir + "/../output/rustc_lexer/src/lib.ts");
  expect(ts).toContain("unicode_ident.is_xid_start(c)");
  expect(ts).toContain("unicode_ident.is_xid_continue(c)");
  expect(similarity(rs, ts)).toBeGreaterThanOrEqual(0.6);
  const realPath = import.meta.dir + "/../src/compat.ts";
  const js = new Bun.Transpiler({ loader: "ts" }).transformSync(ts.replace("../../../src/compat", realPath));
  const lexer = await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));
  for (const c of ["a", "中", "𐐀", "_"]) {
    expect(lexer.is_id_start(c)).toBe(true);
    expect(lexer.is_id_continue(c)).toBe(true);
  }
  for (const c of ["1", "\u0301"]) {
    expect(lexer.is_id_start(c)).toBe(false);
    expect(lexer.is_id_continue(c)).toBe(true);
  }
  for (const c of ["!", " ", "😀"]) {
    expect(lexer.is_id_start(c)).toBe(false);
    expect(lexer.is_id_continue(c)).toBe(false);
  }
});

test("is_ident preserves Rust iterator calls and handles Unicode scalars", async () => {
  const source = await Bun.file(import.meta.dir + "/../compiler/rustc_lexer/src/lib.rs").text();
  const rs = source.slice(source.indexOf("pub fn is_whitespace("),
    source.lastIndexOf("\n}", source.indexOf("pub enum FrontmatterAllowed")) + 2);
  const ts = translate(rs, import.meta.dir + "/../output/rustc_lexer/src/lib.ts");
  expect(similarity(rs, ts)).toBeGreaterThanOrEqual(0.6);
  expect(ts).toContain("str(string).chars()");
  expect(ts).toContain("chars.next()");
  expect(ts).toContain("chars.all(is_id_continue)");
  const js = new Bun.Transpiler({ loader: "ts" }).transformSync(
    ts.replace("../../../src/compat", import.meta.dir + "/../src/compat.ts"));
  const { is_ident } = await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));
  for (const name of ["fn", "main", "println", "_", "_中", "𐐀1", "a\u0301", "a𐐀"]) {
    expect(is_ident(name)).toBe(true);
  }
  for (const name of ["", "1a", "\u0301x", "a!", "a😀", "a b", "a\0b"]) {
    expect(is_ident(name)).toBe(false);
  }
});

test("all short-circuits and leaves the next scalar available", async () => {
  const { str } = await import("../src/compat");
  const text = str("𐐀!中");
  const chars = text.chars();
  expect(chars.all(c => c !== "!")).toBe(false);
  expect(chars.next()).toBe("中");
  expect(chars.next()).toBeNull();
  expect(chars.all(() => false)).toBe(true);
  expect(text.chars().next()).toBe("𐐀");
});

test("TokenKind preserves numeric tags and associates fields with five payloads", async () => {
  const source = await Bun.file(import.meta.dir + "/../compiler/rustc_lexer/src/lib.rs").text();
  const start = source.indexOf("pub enum TokenKind {");
  expect(start).toBeGreaterThan(0);
  const rs = source.slice(start, source.indexOf("\n}", start) + 2);
  const ts = translate(rs, import.meta.dir + "/../output/rustc_lexer/src/lib.ts");
  expect(similarity(rs, ts)).toBeGreaterThanOrEqual(0.6);
  expect(ts.match(/ as Tag</g)).toHaveLength(5);
  expect(ts).toContain("export type TokenKind = Variant<typeof TokenKind>");
  expect(ts).toContain("doc_style: Option<DocStyle>");
  expect(ts).toContain("suffix_start: u32");
  const js = new Bun.Transpiler({ loader: "ts" }).transformSync(ts);
  const { TokenKind } = await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));
  expect(Object.values(TokenKind)).toEqual(Array.from({ length: 43 }, (_, i) => i));
  expect(TokenKind.Ident).toBe(4);
  expect(TokenKind.Plus).toBe(36);
  expect(TokenKind.Eof).toBe(42);
  const comment = { tag: TokenKind.BlockComment, doc_style: null, terminated: true };
  expect(comment.tag).toBe(1);
});

test("mixed enum rejects fields colliding with the numeric tag", () => {
  expect(() => translate("pub enum E { A, B { tag: bool } }")).toThrow("衝突");
});

test("mixed enum match reads the payload tag once", async () => {
  const ts = translate(`pub enum K { Plus, Comment { done: bool }, Literal { suffix: u32 }, Other }
pub fn inspect(k: K) -> u32 {
    match k {
        K::Plus => 1,
        K::Comment { done } => if done { 2 } else { 3 },
        K::Literal { suffix, .. } => suffix,
        _ => 0,
    }
}`);
  expect(ts.match(/k\.tag/g)).toHaveLength(1);
  expect(ts).toContain("switch (k.tag)");
  const js = new Bun.Transpiler({ loader: "ts" }).transformSync(ts);
  const { inspect, K } = await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));
  expect(inspect(K.Plus)).toBe(1);
  expect(inspect(K.Other)).toBe(0);
  expect(inspect({tag: K.Comment, done: true})).toBe(2);
  expect(inspect({tag: K.Comment, done: false})).toBe(3);
  expect(inspect({tag: K.Literal, suffix: 15})).toBe(15);
});

test("rustc_lexer Base preserves explicit numeric discriminants", async () => {
  const src = await Bun.file(import.meta.dir + "/../compiler/rustc_lexer/src/lib.rs").text();
  const start = src.indexOf("pub enum Base {");
  expect(start).toBeGreaterThan(0);
  const rs = src.slice(src.lastIndexOf("#[derive", start), src.indexOf("\n}", start) + 2);
  const ts = translate(rs);
  expect(similarity(rs, ts)).toBeGreaterThanOrEqual(0.6);
  const js = new Bun.Transpiler({ loader: "ts" }).transformSync(ts);
  const { Base } = await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));
  expect([Base.Binary, Base.Octal, Base.Decimal, Base.Hexadecimal]).toEqual([2, 8, 10, 16]);
  expect(() => translate("pub enum E { A = 9007199254740993 }")).toThrow("安全整數");
  expect(() => translate("pub enum E { A = 1, B { x: bool } }")).toThrow("指定數值");
});

test("all-payload enums retain numeric tags and resolve earlier field references", async () => {
  const src = await Bun.file(import.meta.dir + "/../compiler/rustc_lexer/src/lib.rs").text();
  const start = src.indexOf("pub enum LiteralKind {");
  const end = src.indexOf("\n}", start) + 2;
  const rs = src.slice(start, end);
  const target = import.meta.dir + "/../output/rustc_lexer/src/lib.ts";
  const literal = translate(rs, target);
  expect(similarity(rs, literal)).toBeGreaterThanOrEqual(0.6);
  expect(literal).toContain("export type LiteralKindValue = Tagged<typeof LiteralKind,");
  const combined = src.slice(src.indexOf("pub enum TokenKind {"), end) + `
pub fn closed(value: LiteralKind) -> bool {
    match value {
        LiteralKind::Str { terminated } => terminated,
        _ => false,
    }
}`;
  const ts = translate(combined, target);
  expect(ts).toContain("kind: LiteralKindValue,");
  expect(ts).toContain("value: LiteralKindValue");
  expect(ts).toContain("switch (value.tag)");
  expect(ts).not.toContain("typeof value");
  const js = new Bun.Transpiler({loader:"ts"}).transformSync(ts);
  const { LiteralKind, closed } = await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));
  expect(LiteralKind.Str).toBe(4);
  expect(closed({ tag: LiteralKind.Str, terminated: true })).toBe(true);
  expect(closed({ tag: LiteralKind.RawStr, n_hashes: null })).toBe(false);
});

test("Token through Base share one import and keep Rust field names", async () => {
  const src = await Bun.file(import.meta.dir + "/../compiler/rustc_lexer/src/lib.rs").text();
  const start = src.indexOf("pub struct Token {");
  const end = src.indexOf("\n}", src.indexOf("pub enum Base {")) + 2;
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);
  const rs = src.slice(start, end);
  const ts = translate(rs, import.meta.dir + "/../output/rustc_lexer/src/lib.ts");
  expect(similarity(rs, ts)).toBeGreaterThanOrEqual(0.6);
  expect(ts.match(/^import /gm)).toHaveLength(1);
  expect(ts).toContain("export interface GuardedStr {\n    n_hashes: u32,\n    terminated: bool,\n    token_len: u32,\n}");
  expect(ts).toContain("export type RawStrErrorValue = Tagged<typeof RawStrError");
  const js = new Bun.Transpiler({ loader: "ts" }).transformSync(ts);
  const {Token, TokenKind, LiteralKind} = await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));
  expect(Token.new(TokenKind.Ident, 4)).toEqual({ kind: TokenKind.Ident, len: 4 });
  const literal = {tag: TokenKind.Literal, kind: {tag: LiteralKind.Str, terminated: true}, suffix_start: 15};
  expect(Token.new(literal, 15)).toEqual({ kind: literal, len: 15 });
});

test("standalone struct keeps private fields and rejects scopes outside its root", () => {
  expect(translate("pub struct Item { pub tag: u32, pub valid: bool }")).toContain("export interface Item");
  expect(translate("pub struct Private { hidden: bool }")).toContain("hidden: bool");
  expect(()=>translate("pub struct Private { pub(super) hidden: bool }")).toThrow("可見性");
});

test("upstream tokenize pulls one token at a time and excludes Eof", async () => {
  const src = await Bun.file(import.meta.dir + "/../compiler/rustc_lexer/src/lib.rs").text();
  const start = src.indexOf("pub fn tokenize(");
  const end = src.indexOf("\n}", src.indexOf("pub enum FrontmatterAllowed")) + 2;
  expect(end).toBeGreaterThan(start);
  const rs = src.slice(start, end);
  const ts = translate(rs, import.meta.dir + "/../output/rustc_lexer/src/lib.ts");
  expect(similarity(rs, ts)).toBeGreaterThanOrEqual(0.6);
  expect(ts).toContain("std.iter.from_fn");
  // Isolate the generated producer until Cursor.advance_token is translated.
  const stub = `
    const TokenKind = { Ident: 0, Eof: 1 };
    export let reads = 0;
    const Cursor = {
      new(text, mode) {
        if (mode !== FrontmatterAllowed.No) throw Error("wrong mode");
        let i = 0;
        return { advance_token() {
          reads++;
          return i < text.length ? { kind: TokenKind.Ident, text: text[i++] } : { kind: TokenKind.Eof };
        } };
      }
    };`;
  const js = new Bun.Transpiler({loader: "ts"}).transformSync(
    ts.replace("../../../src/compat", import.meta.dir + "/../src/compat.ts") + stub);
  const lexer = await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));
  const it = lexer.tokenize("ab", lexer.FrontmatterAllowed.No);
  expect(lexer.reads).toBe(0);
  expect(it.next()).toEqual({kind: 0, text: "a"});
  expect(lexer.reads).toBe(1);
  expect([...it]).toEqual([{kind: 0, text: "b"}]);
  expect(lexer.reads).toBe(3);
  expect(lexer.tokenize("", lexer.FrontmatterAllowed.No).next()).toBeNull();
});

async function cursorFragment(endMarker: string) {
  const src = await Bun.file(import.meta.dir + "/../compiler/rustc_lexer/src/lib.rs").text();
  const start = src.indexOf("pub fn tokenize(");
  const end = src.indexOf(endMarker, start);
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);
  const rs = src.slice(start, end);
  // Close the partial impl for parsing. Score only the original upstream span.
  const ts = translate(rs + "\n}", import.meta.dir + "/../output/rustc_lexer/src/lib.ts");
  expect(similarity(rs, ts)).toBeGreaterThanOrEqual(0.6);
  expect(ts).toContain("export class Cursor");
  expect(ts).toContain("type Chars");
  const js = new Bun.Transpiler({loader: "ts"}).transformSync(
    ts.replace("../../../src/compat", import.meta.dir + "/../src/compat.ts"));
  return import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));
}

test("Cursor preserves scalar lookahead and counts UTF-8 bytes", async () => {
  const {Cursor, FrontmatterAllowed} = await cursorFragment("    /// Moves to a substring");
  const cursor = Cursor.new("a中𐐀\0é", FrontmatterAllowed.No);
  expect(cursor.prev()).toBe("\0");
  expect([cursor.first(), cursor.second(), cursor.third()]).toEqual(["a", "中", "𐐀"]);
  expect(cursor.pos_within_token()).toBe(0);
  expect(cursor.bump()).toBe("a");
  expect(cursor.bump()).toBe("中");
  expect(cursor.pos_within_token()).toBe(4);
  expect(cursor.as_str()).toBe("𐐀\0é");
  cursor.reset_pos_within_token();
  expect(cursor.bump()).toBe("𐐀");
  expect(cursor.pos_within_token()).toBe(4);
  expect(cursor.first()).toBe("\0");
  expect(cursor.is_eof()).toBe(false);
  expect(cursor.bump()).toBe("\0");
  expect(cursor.bump()).toBe("é");
  expect(cursor.pos_within_token()).toBe(7);
  expect(cursor.is_eof()).toBe(true);
  expect(cursor.first()).toBe("\0");
  expect(cursor.bump()).toBeNull();
  expect(cursor.prev()).toBe("é");
});

test("memchr searches all byte values and str slices only at UTF-8 boundaries", async () => {
  const { memchr, str } = await import("../src/compat");
  const text = "中👩🏽‍💻🙂\0é!";
  const bytes = str(text).as_bytes();
  const encoded = new TextEncoder().encode(text);
  for (let byte = 0; byte <= 255; byte++) {
    const index = encoded.indexOf(byte);
    expect(memchr.memchr(byte, bytes)).toBe(index < 0 ? null : index);
  }
  const boundaries = [0, 3, 7, 11, 14, 18, 22, 23, 25, 26];
  for (let n = -1; n <= encoded.length + 1; n++) {
    if (boundaries.includes(n)) {
      expect(str(text, n).chars().as_str()).toBe(new TextDecoder().decode(encoded.slice(n)));
    } else {
      expect(() => str(text, n)).toThrow(RangeError);
    }
  }
});

test("upstream Cursor consumes bytes, predicates and delimiters without splitting emoji", async () => {
  const { Cursor, FrontmatterAllowed } = await cursorFragment("    /// Parses a token");
  const cursor = Cursor.new("中👩🏽‍💻🙂\0é!", FrontmatterAllowed.No);
  expect(() => cursor.bump_bytes(2)).toThrow(RangeError);
  cursor.bump_bytes(3);
  expect([cursor.first(), cursor.second(), cursor.third()]).toEqual(["👩", "🏽", "\u200d"]);
  cursor.eat_until(0xf0);
  expect(cursor.pos_within_token()).toBe(3);
  expect(() => cursor.eat_until(0x9f)).toThrow(RangeError);
  cursor.eat_while((c: string) => c !== "\0");
  expect(cursor.pos_within_token()).toBe(22);
  cursor.eat_until(0xc3);
  expect(cursor.as_str()).toBe("é!");
  expect(cursor.pos_within_token()).toBe(23);
  cursor.eat_until(10);
  expect(cursor.is_eof()).toBe(true);
  cursor.eat_while(() => true);
  expect(cursor.pos_within_token()).toBe(26);
});

async function advanceFragment(change = (rs: string) => rs + "}") {
  const src = await Bun.file(import.meta.dir + "/../compiler/rustc_lexer/src/lib.rs").text();
  const target = import.meta.dir + "/../output/rustc_lexer/src/lib.ts";
  const root = import.meta.dir+"/../compiler";
  const index = moduleIndex(root,import.meta.dir+"/../output");
  const resolver=index.resolver(root+"/rustc_lexer/src/lib.rs",target,()=>undefined);
  const defs = src.slice(0,src.indexOf("\n}",src.indexOf("pub enum Base {"))+2);
  const rs = change(src.slice(src.indexOf("pub fn tokenize("), src.indexOf("    /// Given that one")));
  const combined = defs+"\n"+rs;
  const ts = translate(combined, target,resolver);
  expect(ts.match(/^import .* from /gm)).toHaveLength(1);
  expect(ts.split("\n")[0]).toContain("unicode_properties");
  expect(ts.split("\n")[0]).toContain("UnicodeEmoji");
  expect(ts.split("\n")[0]).toContain("type Chars");
  expect(similarity(combined, ts)).toBeGreaterThanOrEqual(0.6);
  expect(similarity(rs, ts.slice(ts.indexOf("export function tokenize(")))).toBeGreaterThanOrEqual(0.6);
  expect(ts.match(/const K = TokenKind;/g)).toHaveLength(1);
  expect(ts).toContain("tag: LiteralKind.RawStr");
  expect(ts).toContain("tag: TokenKind.Literal");
  const js = new Bun.Transpiler({loader: "ts"}).transformSync(
    ts.replace("../../../src/compat", import.meta.dir + "/../src/compat.ts"));
  return import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));
}

test("translated advance_token dispatches punctuation, guards and EOF", async () => {
  const {tokenize, Cursor, FrontmatterAllowed, TokenKind: K} = await advanceFragment();
  const input = ";,.(){}[]@#~?:$=!<>-&|+*^%/";
  const expected = [K.Semi, K.Comma, K.Dot, K.OpenParen, K.CloseParen, K.OpenBrace, K.CloseBrace,
    K.OpenBracket, K.CloseBracket, K.At, K.Pound, K.Tilde, K.Question, K.Colon, K.Dollar, K.Eq,
    K.Bang, K.Lt, K.Gt, K.Minus, K.And, K.Or, K.Plus, K.Star, K.Caret, K.Percent, K.Slash];
  const it = tokenize(input, FrontmatterAllowed.No);
  for (const kind of expected) expect(it.next()).toEqual({kind, len: 1});
  expect(it.next()).toBeNull();
  const cursor = Cursor.new(' \n###"! ', FrontmatterAllowed.Yes);
  expect(cursor.advance_token()).toEqual({kind: K.Whitespace, len: 2});
  expect(cursor.frontmatter_allowed).toBe(FrontmatterAllowed.Yes);
  expect(cursor.advance_token()).toEqual({kind: K.GuardedStrPrefix, len: 2});
  expect(cursor.frontmatter_allowed).toBe(FrontmatterAllowed.No);
  expect(cursor.advance_token()).toEqual({kind: K.GuardedStrPrefix, len: 2});
  expect(cursor.advance_token()).toEqual({kind: K.Bang, len: 1});
  expect(Cursor.new("", FrontmatterAllowed.No).advance_token()).toEqual({kind: K.Eof, len: 0});
});

test("char dispatch follows changed Rust arms including non-BMP literals", async () => {
  const {tokenize, FrontmatterAllowed, TokenKind: K} = await advanceFragment(
    rs => rs.replace("';' => Semi,", "';' => Dot,\n // another arm\n '🙂' => Semi,") + "}");
  expect([...tokenize(";🙂", FrontmatterAllowed.No)]).toEqual([
    {kind: K.Dot, len: 1}, {kind: K.Semi, len: 4},
  ]);
});

test("translated rustc_lexer consumes tests/fixtures/hello.rs and UTF-8 string literals", async () => {
  const src = await Bun.file(import.meta.dir + "/../compiler/rustc_lexer/src/lib.rs").text();
  const section = (from: string, to?: string) => {
    const start = src.indexOf(from);
    const end = to ? src.indexOf(to, start) : src.length;
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    return src.slice(start, end);
  };
  const extra = section("    fn whitespace(", "    fn c_or_byte_string(")
    + section("    fn double_quoted_string(", "    /// Attempt to lex for a guarded")
    + section("    fn eat_literal_suffix(");
  const lexer = await advanceFragment(rs => rs + extra);
  const {tokenize, FrontmatterAllowed, TokenKind: K, LiteralKind: L} = lexer;
  const hello = await Bun.file(import.meta.dir + "/../tests/fixtures/hello.rs").text();
  const tokens = tokenize(hello, FrontmatterAllowed.Yes);
  const literal = (terminated: boolean, suffix_start: number) =>
    ({tag: K.Literal, kind: {tag: L.Str, terminated}, suffix_start});
  const expected = [
    [K.Ident, "fn"], [K.Whitespace, " "], [K.Ident, "main"], [K.OpenParen, "("],
    [K.CloseParen, ")"], [K.Whitespace, " "], [K.OpenBrace, "{"], [K.Whitespace, "\n    "],
    [K.Ident, "println"], [K.Bang, "!"], [K.OpenParen, "("], [literal(true, 15), '"Hello, world!"'],
    [K.CloseParen, ")"], [K.Semi, ";"], [K.Whitespace, "\n"], [K.CloseBrace, "}"], [K.Whitespace, "\n"],
  ];
  const bytes = Buffer.from(hello);
  let offset = 0;
  for (const [kind, text] of expected) {
    const token = tokens.next();
    expect(token).toEqual({kind, len: Buffer.byteLength(text)});
    expect(bytes.toString("utf8", offset, offset + token.len)).toBe(text);
    offset += token.len;
  }
  expect(offset).toBe(bytes.length);
  expect(tokens.next()).toBeNull();
  const quoted = String.raw`"中👩🏽‍💻\"🙂\\"`;
  const n = Buffer.byteLength(quoted);
  const scan = (s: string) => [...tokenize(s, FrontmatterAllowed.No)];
  expect(scan(quoted + "abc")).toEqual([{kind: literal(true, n), len: n + 3}]);
  expect(scan('"🙂')).toEqual([{kind: literal(false, 5), len: 5}]);
  expect(scan("中🙂")).toEqual([{kind: K.InvalidIdent, len: 7}]);
  expect(scan("🙂")).toEqual([{kind: K.InvalidIdent, len: 4}]);
});

test("the lexer follows the enum declarations even when their names and glob order change",async()=>{
  const src=await Bun.file(import.meta.dir+"/../compiler/rustc_lexer/src/lib.rs").text();
  const rs=("use self::TokenKind::*;\nuse LiteralKind::*;\n"+
    src.slice(src.indexOf("pub struct Token {"),src.indexOf("\n}",src.indexOf("pub enum Base {"))+2)+
    src.slice(src.indexOf("pub fn tokenize("),src.indexOf("    /// Given that one"))+"}")
    .replaceAll("TokenKind","Lexeme").replaceAll("LiteralKind","Spelling");
  const ts=translate(rs,import.meta.dir+"/../output/rustc_lexer/src/lib.ts");
  expect(similarity(rs,ts)).toBeGreaterThanOrEqual(0.6);
  expect(ts).toContain("const K = Lexeme;");
  expect(ts).toContain("tag: Spelling.RawStr");
  expect(ts).toContain("tag: Lexeme.Literal");
  expect(ts).not.toContain("TokenKind");
  expect(ts).not.toContain("LiteralKind");
  const js=new Bun.Transpiler({loader:"ts"}).transformSync(
    ts.replace("../../../src/compat",import.meta.dir+"/../src/compat.ts"));
  const {tokenize,Lexeme,FrontmatterAllowed}=await import("data:text/javascript;base64,"+Buffer.from(js).toString("base64"));
  expect([...tokenize(";,",FrontmatterAllowed.No)]).toEqual([{kind:Lexeme.Semi,len:1},{kind:Lexeme.Comma,len:1}]);
});

test("local enum globs resolve only used variants and preserve explicit paths and patterns",async()=>{
  const source=`use self::Flag::*;
pub enum Flag { Ready, Complete, Waiting { done: bool } }
pub enum Other { Ready, Idle }
pub fn finished(value: Flag) -> bool {
    match value {
        Waiting { done } => done,
        Complete => true,
        _ => false,
    }
}
pub fn initial() -> Flag { Ready }
pub fn other() -> Other { Other::Ready }
use Other::*;`;
  expect(()=>translate(source)).toThrow("萬用匯入名稱衝突 Ready");
  const resolved=source.replace("{ Ready }","{ Flag::Ready }");
  const ts=translate(resolved,import.meta.dir+"/../output/rustc_lexer/src/lib.ts");
  expect(ts).not.toContain("const Idle =");
  expect(ts).toContain("case Flag.Waiting:");
  expect(ts).toContain("value === Flag.Complete");
  const js=new Bun.Transpiler({loader:"ts"}).transformSync(ts);
  const {finished,Flag,initial}=await import("data:text/javascript;base64,"+Buffer.from(js).toString("base64"));
  expect(finished(initial())).toBe(false);
  expect(finished(Flag.Complete)).toBe(true);
  expect(finished({tag:Flag.Waiting,done:true})).toBe(true);
});

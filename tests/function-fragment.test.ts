import {FollowedByType} from "../output/rustc_parse/src/parser/mod.partial";
import {test,expect} from "bun:test";
import {functionFragment} from "../src/function-fragment";
import {Parser,FnContext} from "../output/rustc_parse/src/parser/function.partial";
import {Lexer} from "../output/rustc_parse/src/lexer/tokentrees.partial";
import {Cursor,FrontmatterAllowed} from "../output/rustc_lexer/src/lib.partial";
import {Const,Extern,Safety,VisibilityKind} from "../output/rustc_ast/src/ast.partial";
import {Case,Span} from "../src/parse-compat";
import {ParseSess} from "../src/parse-session";
import {exp} from "../output/rustc_parse/src/parser/token_type.partial";

function parser(text:string) {
  const psess=new ParseSess();
  const lexer=new Lexer(psess,0,0,text,Cursor.new(text,FrontmatterAllowed.Yes),null);
  return Parser.new(psess,lexer.lex_token_trees(false).tts,null);
}

function parse(p:Parser) {
  const mode={req_name:()=>true,context:FnContext.Free,req_body:true,allow_const_params:true};
  const vis={kind:VisibilityKind.Inherited,span:Span.shrink_to_lo(p.token.span)};
  return p.parse_fn([],mode,p.token.span,vis,Case.Sensitive);
}

test("function signatures and body flags regenerate from rustc",async()=>{
  const {target,ts}=await functionFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const source=await Bun.file("compiler/rustc_parse/src/parser/function.rs").text();
  const changed=await functionFragment(source.replace("self.in_fn_body = true;","self.in_fn_body = false;")
    .replace("AllowPlus::Yes, RecoverReturnSign::Yes","AllowPlus::No, RecoverReturnSign::No"));
  expect(changed.ts).toContain("self.in_fn_body = false;");
  expect(changed.ts).toContain("self.parse_fn_decl(fn_parse_mode, AllowPlus.No, RecoverReturnSign.No)");
},20000);

test("parse_fn reads the signature and macro block of hello.rs in one call",async()=>{
  const p=parser(await Bun.file("examples/hello.rs").text());
  const {ident,sig,generics,contract,body}=parse(p);
  expect(ident.name).toBe("main");
  expect(sig.header).toEqual({constness:Const.No,safety:Safety.Default,coroutine_marker:null,ext:Extern.None});
  expect(sig.span).toEqual({lo:0,hi:9});
  expect(sig.decl.inputs).toEqual([]);
  expect(sig.decl.output).toEqual({tag:"Default",ret:{lo:9,hi:9}});
  expect(generics.span).toEqual({lo:7,hi:7});
  expect(generics.where_clause.span).toEqual({lo:9,hi:9});
  expect(contract).toBeNull();
  expect(body?.span).toEqual({lo:10,hi:44});
  const stmt=body?.stmts[0];
  if(stmt?.kind.tag!=="MacCall")throw Error("expected macro");
  expect(stmt.kind.data.mac.path.segments[0].ident.name).toBe("println");
  expect(p.in_fn_body).toBe(false);
  expect(p.check(exp.Eof)).toBe(true);
});

test("each function stops before its sibling and preserves UTF-8 byte spans",()=>{
  const header="const unsafe fn 名字() -> ()";
  const p=parser(header+' { 印出!("🙂"); } fn next() {}');
  const first=parse(p);
  expect(first.sig.span.hi).toBe(Buffer.byteLength(header));
  expect(first.sig.header.constness).toEqual(Const.Yes({lo:0,hi:5}));
  expect(first.sig.header.safety).toEqual(Safety.Unsafe({lo:6,hi:12}));
  expect(first.sig.decl.output.tag).toBe("Ty");
  expect(first.ident.name).toBe("名字");
  expect(first.body?.stmts.length).toBe(1);
  expect(p.check_keyword(exp.Fn)).toBe(true);
  const second=parse(p);
  expect(second.ident.name).toBe("next");
  expect(second.body?.stmts).toEqual([]);
  expect(p.check(exp.Eof)).toBe(true);
});

test("semicolon extends the signature without mutating the right parenthesis",()=>{
  const {sig,body}=parse(parser("fn test();"));
  expect(sig.span.hi).toBe(10);
  expect(sig.decl.output).toEqual({tag:"Default",ret:{lo:9,hi:9}});
  expect(body).toBeNull();
});

test("failure restores the caller's function scope and rejects unsupported syntax",()=>{
  const path=parse(parser("fn main() { x; }")).body?.stmts[0].kind;
  if(path?.tag!=="Semi")throw Error("expected semicolon");
  expect(path.expr.kind.tag).toBe("Path");
  for(const text of ["fn main() { x + y; }","fn main(x: ()) {}","main() {}","fn main()","fn main {}"]) {
    const p=parser(text);
    expect(()=>parse(p)).toThrow(SyntaxError);
    expect(p.in_fn_body).toBe(false);
  }
  const p=parser("fn nested() {}");
  p.in_fn_body=true;
  parse(p);
  expect(p.in_fn_body).toBe(true);
});

test("visibility and function lookahead leave the first qualifier in place",()=>{
  for(const text of ["fn x() {}", "pub fn x() {}", "pub const unsafe fn x() {}"]) {
    const p=parser(text);
    const vis=p.parse_visibility(FollowedByType.No);
    const explicit=text.startsWith("pub");
    expect(vis.kind).toBe(explicit?VisibilityKind.Public:VisibilityKind.Inherited);
    expect(vis.span).toEqual({lo:0,hi:explicit?3:0});
    const before=p.token;
    expect(p.check_fn_front_matter(true,Case.Sensitive)).toBe(true);
    expect(p.token).toBe(before);
    expect(parse(p).ident.name).toBe("x");
  }
  expect(parser("const x: ()").check_fn_front_matter(true,Case.Sensitive)).toBe(false);
  expect(()=>parser("pub(crate) fn f() {}").parse_visibility(FollowedByType.No)).toThrow(SyntaxError);
});

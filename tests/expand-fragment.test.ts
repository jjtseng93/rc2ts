import {functionItem} from "../src/ast";
import {expect,test} from "bun:test";
import {expandFragment} from "../src/expand-fragment";
import {Session,CompilerInput,StripTokens,new_parser_from_source_str} from "../src/interface";
import {Edition,token} from "../src/quoted";
import {span,AstFragmentKind as Kind} from "../src/rules";
import {ExtCtxt} from "../src/expand";
import {compile_declarative_macro,expand} from "../output/rustc_expand/src/mbe/macro_rules.partial";

function expansion(rhs:string) {
  const input='m {($($tt:tt)*) => {'+rhs+'}} ("中👩🏽‍💻")';
  const sess=new Session({input:CompilerInput.Str("input",input)});
  const p=new_parser_from_source_str(sess.psess,"input",input,StripTokens.Nothing);
  const ident=p.parse_ident(),body=p.parse_delim_args();
  const def={body,macro_rules:true,eii_declaration:null};
  const expander=compile_declarative_macro(sess,null,def,ident,span(body.dspan),42,Edition.Edition2024);
  const cx=new ExtCtxt(sess,{id:1,lint_node_id:3,is_trailing_mac:true});
  const args=p.parse_delim_args();
  return expand(expander,cx,span(args.dspan),args.tokens);
}

test("the AST fragment macro and parser arms regenerate from upstream",async()=>{
  const {ts,target}=await expandFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const rust=await Bun.file("compiler/rustc_expand/src/expand.rs").text();
  const changed=await expandFragment(rust.replace('"statement";','"stmt";')
    .replace("this.parse_full_stmt(AttemptLocalParseRecovery::Yes)","this.parse_full_stmt(AttemptLocalParseRecovery::No)"));
  expect(changed.ts).toContain('case AstFragmentKind.Stmts: return "stmt"');
  expect(changed.ts).toContain("parse_full_stmt(AttemptLocalParseRecovery.No)");
});

test("statement expansion parses a block with nested calls and consumes all tokens",()=>{
  const result=expansion("{ $crate::out::write($crate::fmt!($($tt)*)); } after();");
  const fragment=result.make(Kind.Stmts);
  if(fragment.tag!=="Stmts")throw Error("stmts");
  expect(fragment.stmts.map(s=>s.kind.tag)).toEqual(["Expr","Semi"]);
  const outer=fragment.stmts[0].kind;
  if(outer.tag!=="Expr" || outer.expr.kind.tag!=="Block")throw Error("block");
  const inner=outer.expr.kind.first.stmts[0].kind;
  if(inner.tag!=="Semi" || inner.expr.kind.tag!=="Call")throw Error("call");
  const {fun,args}=inner.expr.kind;
  if(fun.kind.tag!=="Path" || args[0].kind.tag!=="MacCall")throw Error("args");
  expect(fun.kind.second.segments.map(s=>s.ident.name)).toEqual(["$crate","out","write"]);
  expect(args[0].kind.mac.path.segments.map(s=>s.ident.name)).toEqual(["$crate","fmt"]);
  expect(result.parser.token.kind).toBe(token.Eof);
});

test("expression fragments accept one trailing semicolon but never discard leftover input",()=>{
  expect(expansion("f();").make(Kind.Expr).tag).toBe("Expr");
  expect(expansion("{f();}").make(Kind.Expr).tag).toBe("Expr");
  expect(()=>expansion("f();;").make(Kind.Expr)).toThrow("incomplete expression");
  expect(()=>expansion("f();g()").make(Kind.Expr)).toThrow("incomplete expression");
  expect(()=>expansion("f();").make(Kind.MethodReceiverExpr)).toThrow("incomplete expression");
  expect(expansion("").make(Kind.OptExpr).ast).toBeNull();
  expect(expansion("x").make(Kind.OptExpr).ast).not.toBeNull();
  expect(expansion("").make(Kind.Stmts).stmts).toEqual([]);
});

test("other supported fragment kinds dispatch to the existing type, item and crate parsers",()=>{
  expect(expansion("()").make(Kind.Ty).tag).toBe("Ty");
  const items=expansion("fn a() {} fn b() {}").make(Kind.Items);
  if(items.tag!=="Items")throw Error("items");
  expect(items.ast).toHaveLength(2);
  const krate=expansion("fn main() {}").make(Kind.Crate);
  if(krate.tag!=="Crate")throw Error("crate");
  expect(functionItem(krate.ast.items[0].kind).ident.name).toBe("main");
});

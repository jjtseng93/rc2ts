import {TyKind} from "../output/rustc_ast/src/ast.partial";
import {test,expect} from "bun:test";
import {tyFragment} from "../src/ty-fragment";
import {Parser,AllowPlus,RecoverQPath,RecoverReturnSign,can_recover} from "../output/rustc_parse/src/parser/ty.partial";
import {Lexer} from "../output/rustc_parse/src/lexer/tokentrees.partial";
import {Cursor,FrontmatterAllowed} from "../output/rustc_lexer/src/lib.partial";
import {TokenKind as K} from "../output/rustc_ast/src/token.partial";
import {ParseSess} from "../src/parse-compat";
import {DUMMY_NODE_ID} from "../src/ast";
import {exp} from "../output/rustc_parse/src/parser/token_type.partial";

function parser(text:string) {
  const psess=new ParseSess();
  const lexer=new Lexer(psess,0,0,text,Cursor.new(text,FrontmatterAllowed.Yes),null);
  return Parser.new(psess,lexer.lex_token_trees(false).tts,null);
}
function output(text:string) {
  const p=parser("名字() "+text+" {}");
  p.parse_ident();
  p.parse_paren_comma_seq(()=>p.parse_ident());
  const result=p.parse_ret_ty(AllowPlus.Yes,RecoverQPath.Yes,RecoverReturnSign.Yes);
  expect(p.check(exp.OpenBrace)).toBe(true);
  return result;
}

test("type parser regenerates calls and variants from upstream",async()=>{
  const {target,ts}=await tyFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const source=await Bun.file("compiler/rustc_parse/src/parser/ty.rs").text();
  const changed=await tyFragment(source.replace("TyKind::Never","TyKind::Infer")
    .replace("token::FatArrow | token::Colon","token::FatArrow | token::Semi"));
  expect(changed.ts).toContain("self.eat(exp.Bang) ? TyKind.Infer");
  expect(changed.ts).toContain("tok === token.Semi");
},20000);

test("implicit and explicit unit results retain distinct UTF-8 spans",()=>{
  expect(output("")).toEqual({tag:"Default",ret:{lo:8,hi:8}});
  expect(output("-> ()")).toEqual({tag:"Ty",ret:{
    kind:TyKind.Tup([]),id:DUMMY_NODE_ID,span:{lo:12,hi:14},
  }});
});

test("parentheses and trailing commas preserve the type tree",()=>{
  const decl=output("-> ((!), (_,), ())");
  if(decl.tag!=="Ty" || decl.ret.kind.tag!=="Tup")throw Error("tuple");
  const [a,b,c]=decl.ret.kind.arg;
  expect(a.kind.tag).toBe("Paren");
  if(a.kind.tag==="Paren")expect(a.kind.parent.kind.tag).toBe("Never");
  expect(b.kind.tag).toBe("Tup");
  if(b.kind.tag==="Tup")expect(b.kind.arg[0].kind.tag).toBe("Infer");
  expect(c.kind).toEqual(TyKind.Tup([]));
});

test("unsupported types and malformed return arrows are rejected",()=>{
  expect(can_recover(RecoverReturnSign.OnlyFatArrow,K.Colon)).toBe(false);
  expect(can_recover(RecoverReturnSign.OnlyFatArrow,K.FatArrow)).toBe(true);
  expect(can_recover(RecoverReturnSign.No,K.FatArrow)).toBe(false);
  for(const arrow of ["->",": ()","=> ()","-> 32","-> (! _)"]) {
    expect(()=>output(arrow)).toThrow(SyntaxError);
  }
});

import { Lexer } from "../output/rustc_parse/src/lexer/mod.partial";
import { Cursor, FrontmatterAllowed } from "../output/rustc_lexer/src/lib.partial";
import { TokenKind as K, LitKind } from "../output/rustc_ast/src/token.partial";
import {Triple} from "../src/parse-compat";
import {ParseSess} from "../src/parse-session";

const text=String(await new Response(Bun.stdin).text());
const lexer=new Lexer(new ParseSess(),8,8,text,Cursor.new(text,FrontmatterAllowed.Yes),null);
for (;;) {
  const {tok,space}=lexer.next_token_from_cursor();
  const k=tok.kind;
  if (k instanceof Triple && k.tag===K.DocComment) console.log(k.right,tok.span.lo,tok.span.hi,space,k.left,k.middle);
  if (typeof k!=="number" && k.tag===K.Literal && "value" in k) {
    const lit=k.value;
    console.log(lit.symbol,tok.span.lo,tok.span.hi,space,lit.kind===LitKind.Str);
  }
  if (typeof k!=="number" && k.tag===K.Ident && "first" in k) console.log(k.first,tok.span.lo,tok.span.hi,space);
  if (typeof k==="number") {
    console.log(k,tok.span.lo,tok.span.hi,space);
    if (k===K.Eof) break;
  }
}

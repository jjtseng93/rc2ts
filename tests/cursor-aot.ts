import { Lexer } from "../output/rustc_parse/src/lexer/tokentrees.partial";
import { Cursor, FrontmatterAllowed } from "../output/rustc_lexer/src/lib.partial";
import {Triple,tag} from "../src/parse-compat";
import {ParseSess} from "../src/parse-session";
import { Token,TokenKind as K,type TokenKindValue } from "../output/rustc_ast/src/token.partial";
import { TokenCursor } from "../output/rustc_ast/src/tokenstream.partial";

function literal(k:TokenKindValue):k is Extract<TokenKindValue,{tag:K.Literal}> { return tag(k)===K.Literal; }
function ident(k:TokenKindValue):k is Extract<TokenKindValue,{tag:K.Ident}> { return tag(k)===K.Ident; }

const text=String(await new Response(Bun.stdin).text());
const lexer=new Lexer(new ParseSess(),0,0,text,Cursor.new(text,FrontmatterAllowed.Yes),null);
const {tts}=lexer.lex_token_trees(false);
const cursor=TokenCursor.new(tts);
for (;;) {
  const {first:tok,second:space}=cursor.next_and_bump();
  if (!(tok instanceof Token)) throw Error("token");
  const k=tok.kind;
  if (typeof k==="number") console.log(k,tok.span.lo,tok.span.hi,space,cursor.depth());
  else if (k instanceof Triple && k.tag===K.DocComment) console.log(k.right,tok.span.lo,tok.span.hi,space,cursor.depth(),k.left,k.middle);
  else if (literal(k) && typeof k==="object" && "value" in k) console.log(k.value.symbol,tok.span.lo,tok.span.hi,space,cursor.depth());
  else if (ident(k) && typeof k==="object" && "first" in k) console.log(k.first,tok.span.lo,tok.span.hi,space,cursor.depth());
  else throw Error("unexpected variant");
  if (k===K.Eof) break;
}

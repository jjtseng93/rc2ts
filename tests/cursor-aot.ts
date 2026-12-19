import {TokenPair} from "../src/token-compat";
import { Lexer } from "../output/rustc_parse/src/lexer/tokentrees.partial";
import { Cursor, FrontmatterAllowed } from "../output/rustc_lexer/src/lib.partial";
import {ParseSess,Triple} from "../src/parse-compat";
import { Token,TokenKind as K, type TokenKindValue } from "../output/rustc_ast/src/token.partial";
import { TokenCursor } from "../output/rustc_ast/src/tokenstream.partial";

function literal(k:TokenKindValue){
  if(typeof k==="object" && "value" in k && k.tag===K.Literal)return k.value.symbol;
  throw Error("literal");
}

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
  else if ("value" in k && k.tag===K.Literal) console.log(literal(k),tok.span.lo,tok.span.hi,space,cursor.depth());
  else if (k instanceof TokenPair && k.tag===K.Ident) console.log(k.first,tok.span.lo,tok.span.hi,space,cursor.depth());
  else throw Error("unexpected variant");
  if (k===K.Eof) break;
}

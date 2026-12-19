import { Lexer } from "../output/rustc_parse/src/lexer/tokentrees.partial";
import { Cursor, FrontmatterAllowed } from "../output/rustc_lexer/src/lib.partial";
import { ParseSess, TokenPair } from "../src/parse-compat";
import { Token,TokenKind as K,IdentKind } from "../output/rustc_ast/src/token.partial";
import { TokenCursor } from "../output/rustc_ast/src/tokenstream.partial";
import { exp } from "../output/rustc_parse/src/parser/token_type.partial";

const text=String(await new Response(Bun.stdin).text());
const lexer=new Lexer(new ParseSess(),0,0,text,Cursor.new(text,FrontmatterAllowed.Yes),null);
const cursor=TokenCursor.new(lexer.lex_token_trees(false).tts);
for(;;) {
  const tok=cursor.next_and_bump().first;
  if(!(tok instanceof Token)) throw Error("token");
  if(tok.is_ident()) {
    const pair=tok.ident();
    if(!pair) throw Error("ident");
    console.log(pair.id.name,tok.is_keyword(exp.Fn.kw),tok.is_ident_named("main"),tok.is_forced_keyword("fn"));
    console.log(tok.is_special_ident(),tok.is_path_segment_keyword(),tok.is_used_keyword(),tok.is_unused_keyword(),tok.is_reserved_ident());
  }
  if(tok.kind===K.Eof) break;
}
const test=Token.new(new TokenPair(K.Lifetime,"'a",IdentKind.Normal),Token.dummy().span);
if(!test.is_lifetime()) throw Error("lifetime");

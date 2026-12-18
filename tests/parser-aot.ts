import {Pair,Quad} from "../src/stream";
import {Token,TokenKindValue} from "../output/rustc_ast/src/token.partial";
import { Lexer } from "../output/rustc_parse/src/lexer/tokentrees.partial";
import { Cursor, FrontmatterAllowed } from "../output/rustc_lexer/src/lib.partial";
import { ParseSess } from "../src/parse-compat";
import { TokenKind as K } from "../output/rustc_ast/src/token.partial";
import { Parser } from "../output/rustc_parse/src/parser/mod.partial";
import { exp,TokenType } from "../output/rustc_parse/src/parser/token_type.partial";

const text=String(await new Response(Bun.stdin).text());
const psess=new ParseSess();
const lexer=new Lexer(psess,0,0,text,Cursor.new(text,FrontmatterAllowed.Yes),null);
const p=Parser.new(psess,lexer.lex_token_trees(false).tts,null);
if (p.num_bump_calls!==0 || p.check(exp.Semi) || !p.expected_token_types.contains(TokenType.Semi)) throw Error("initial");
if (!p.eat_keyword(exp.Fn) || !p.expected_token_types.is_empty()) throw Error("keyword");
if (!p.check_ident()) throw Error("name");
const name=p.token.ident();
if (!name) throw Error("ident");
p.bump();
if(!p.eat(exp.OpenParen) || !p.eat_noexpect(K.CloseParen))throw Error("parameters");
if(!p.eat(exp.OpenBrace))throw Error("body");
const mac=p.token.ident();
if(!mac)throw Error("macro");
p.bump();
if(!p.eat(exp.Bang))throw Error("bang");
const args=p.parse_token_tree();
if(!(args instanceof Quad) || !p.check(exp.Semi))throw Error("args");
const token=args.fourth.get(0);
if(!(token instanceof Pair))throw Error();
const tok=token.first;
if(!(tok instanceof Token))throw Error("literal");
function readLiteral(k:TokenKindValue){
 if(typeof k==="object" && "value" in k && k.tag===K.Literal) return k.value.symbol;
 throw Error("literal");
}
console.log(name.id.name,mac.id.name,readLiteral(tok.kind));
const rest=p.parse_tokens();
if(rest.len()!==1 || !p.eat(exp.CloseBrace) || !p.check(exp.Eof))throw Error("end");
console.log(p.num_bump_calls,p.token.span.lo,p.token.span.hi);

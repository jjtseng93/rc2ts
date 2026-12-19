import { Lexer } from "../output/rustc_parse/src/lexer/tokentrees.partial";
import { Cursor, FrontmatterAllowed } from "../output/rustc_lexer/src/lib.partial";
import {tag} from "../src/parse-compat";
import {ParseSess} from "../src/parse-session";
import { Pair,Quad } from "../src/stream";
import { TokenKind as K,type TokenKindValue } from "../output/rustc_ast/src/token.partial";
const text=String(await new Response(Bun.stdin).text());
const lexer=new Lexer(new ParseSess(),0,0,text,Cursor.new(text,FrontmatterAllowed.Yes),null);
const {open_spacing:spacing,tts}=lexer.lex_token_trees(false);
const body=tts.get(3);
if(!(body instanceof Quad)) throw Error("body");
const args=body.fourth.get(2);
if(!(args instanceof Quad)) throw Error("args");
const arg=args.fourth.get(0);
if(!(arg instanceof Pair)) throw Error("literal");
const k=arg.first.kind;
function literal(k:TokenKindValue):k is Extract<TokenKindValue,{tag:K.Literal}>{return tag(k)===K.Literal}
if(literal(k)&&typeof k==="object")console.log(spacing,tts.len(),body.fourth.len(),k.value.symbol,arg.first.span.hi); else throw Error("string");

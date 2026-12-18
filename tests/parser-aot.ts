import {Case} from "../src/parse-compat";
import {parseElement} from "../src/parser";
import {Pair} from "../src/stream";
import {Stmt,PathSegment} from "../output/rustc_ast/src/ast.partial";
import {Token,TokenKindValue} from "../output/rustc_ast/src/token.partial";
import { Lexer } from "../output/rustc_parse/src/lexer/tokentrees.partial";
import { Cursor, FrontmatterAllowed } from "../output/rustc_lexer/src/lib.partial";
import { ParseSess } from "../src/parse-compat";
import { TokenKind as K } from "../output/rustc_ast/src/token.partial";
import { Parser, AllowPlus, RecoverQPath, RecoverReturnSign } from "../output/rustc_parse/src/parser/ty.partial";
import { exp,TokenType } from "../output/rustc_parse/src/parser/token_type.partial";

const text=String(await new Response(Bun.stdin).text());
const psess=new ParseSess();
const lexer=new Lexer(psess,0,0,text,Cursor.new(text,FrontmatterAllowed.Yes),null);
const p=Parser.new(psess,lexer.lex_token_trees(false).tts,null);
if (p.num_bump_calls!==0 || p.check(exp.Semi) || !p.expected_token_types.contains(TokenType.Semi)) throw Error("initial");
p.parse_constness(Case.Sensitive);
p.parse_coroutine_marker(Case.Sensitive);
p.parse_safety(Case.Sensitive);
p.parse_extern(Case.Sensitive);
if (!p.eat_keyword_case(exp.Fn,Case.Sensitive) || !p.expected_token_types.is_empty()) throw Error("keyword");
if (!p.check_ident()) throw Error("name");
const name=p.parse_ident();
const generics=p.parse_generics();
p.parse_paren_comma_seq(parseElement("Param"));
const paramsEnd=p.prev_token.span.hi;
const output=p.parse_ret_ty(AllowPlus.Yes, RecoverQPath.Yes, RecoverReturnSign.Yes);
if(output.tag==="Default" ? output.ret.lo!==paramsEnd || output.ret.hi!==paramsEnd : output.ret.span.hi!==p.prev_token.span.hi)throw Error("return type");
if(p.parse_contract()!==null)throw Error("contract");
generics.where_clause=p.parse_where_clause();
const block=p.parse_block();
if(!p.check(exp.Eof) || psess.diagnostics.length)throw Error("invalid input");
function readLiteral(k:TokenKindValue){
 if(typeof k==="object" && "value" in k && k.tag===K.Literal) return k.value.symbol;
 throw Error("literal");
}
for(const stmt of block.stmts) show(stmt);
function show(stmt:Stmt) {
  if(!(stmt instanceof Stmt))throw Error("stmt");
  if(stmt.kind.tag==="Empty")return;
  if(stmt.kind.tag!=="MacCall")throw Error("macro");
  const data=stmt.kind.data;
  if(!data)throw Error("data");
  const call=data.mac;
  if(call.args.need_semicolon() && !stmt.has_trailing_semicolon())throw Error("semi");
  const token=call.args.tokens.get(0);
  if(!(token instanceof Pair))throw Error();
  const tok=token.first;
  if(!(tok instanceof Token))throw Error("literal");
  const segments=call.path.segments;
  const last=segments[segments.length-1];
  if(!(last instanceof PathSegment))throw Error("segment");
  const id=last.ident;
  if(!id)throw Error("path");
  const span=call.span();
  console.log(name.name,id.name,readLiteral(tok.kind),span.lo,span.hi);
}
console.log(block.stmts.length,p.approx_token_stream_pos(),p.token.span.lo,p.token.span.hi);

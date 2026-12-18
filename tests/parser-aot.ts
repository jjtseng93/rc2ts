import {FollowedByType} from "../output/rustc_parse/src/parser/mod.partial";
import {Case} from "../src/parse-compat";
import {Pair} from "../src/stream";
import {Stmt,PathSegment} from "../output/rustc_ast/src/ast.partial";
import {Token,TokenKindValue} from "../output/rustc_ast/src/token.partial";
import { Lexer } from "../output/rustc_parse/src/lexer/tokentrees.partial";
import { Cursor, FrontmatterAllowed } from "../output/rustc_lexer/src/lib.partial";
import { ParseSess } from "../src/parse-compat";
import { TokenKind as K } from "../output/rustc_ast/src/token.partial";
import { Parser, FnContext } from "../output/rustc_parse/src/parser/function.partial";
import { exp,TokenType } from "../output/rustc_parse/src/parser/token_type.partial";

const text=String(await new Response(Bun.stdin).text());
const psess=new ParseSess();
const lexer=new Lexer(psess,0,0,text,Cursor.new(text,FrontmatterAllowed.Yes),null);
const p=Parser.new(psess,lexer.lex_token_trees(false).tts,null);
if (p.num_bump_calls!==0 || p.check(exp.Semi) || !p.expected_token_types.contains(TokenType.Semi)) throw Error("initial");
const mode={req_name:()=>true,context:FnContext.Free,req_body:true,allow_const_params:true};
const vis=p.parse_visibility(FollowedByType.No);
if(!p.check_fn_front_matter(true,Case.Sensitive))throw Error("function");
const {ident:name,sig,body:block}=p.parse_fn([],mode,p.token.span,vis,Case.Sensitive);
if(!block || p.in_fn_body)throw Error("body");
const output=sig.decl.output;
if(output.tag==="Default" ? output.ret.lo!==sig.span.hi || output.ret.hi!==sig.span.hi : output.ret.span.hi!==sig.span.hi)throw Error("return type");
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

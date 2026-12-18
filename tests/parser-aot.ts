import {Pair} from "../src/stream";
import {Stmt,PathSegment} from "../output/rustc_ast/src/ast.partial";
import {Token,TokenKindValue} from "../output/rustc_ast/src/token.partial";
import {StripTokens} from "../output/rustc_parse/src/lexer/mod.partial";
import { ParseSess } from "../src/parse-compat";
import { TokenKind as K } from "../output/rustc_ast/src/token.partial";
import { Parser } from "../output/rustc_parse/src/parser/item.partial";
import { exp,TokenType } from "../output/rustc_parse/src/parser/token_type.partial";

import {SourceFile} from "../output/rustc_span/src/lib.partial";
import {new_parser_from_file,new_parser_from_source_str} from "../output/rustc_parse/src/lib.partial";
const [,,path]=process.argv;
const psess=new ParseSess();
const strip=StripTokens.ShebangAndFrontmatter;
const p=path ? await new_parser_from_file(psess,String(path),strip,null) : new_parser_from_source_str(psess,"<stdin>",String(await new Response(Bun.stdin).text()),strip);
if(!(p instanceof Parser))throw Error("parser");
const sm=psess.source_map();
const file=sm.lookup_source_file(p.token.span.lo);
if(!(file instanceof SourceFile) || sm.lookup_byte_offset(file.end_position()).pos!==file.normalized_source_len)throw Error("lookup");
if(file.bytepos_to_file_charpos(file.normalized_source_len)<0 || file.normalized_byte_pos(file.original_relative_byte_pos(file.end_position()))!==file.end_position())throw Error("positions");
if (p.num_bump_calls!==0 || p.check(exp.Semi) || !p.expected_token_types.contains(TokenType.Semi)) throw Error("initial");
const krate=p.parse_crate_mod();
if(p.in_fn_body || !p.check(exp.Eof) || psess.diagnostics.length)throw Error("invalid input");
for(const item of krate.items) {
  if(item.kind.tag!=="Fn")throw Error("function");
  const {ident:name,sig,body:block}=item.kind.item;
  if(!block)throw Error("body");
  const output=sig.decl.output;
  const ret=output.ret;
  if("lo" in ret){
    if(output.tag!=="Default" || ret.lo!==sig.span.hi || ret.hi!==sig.span.hi)throw Error("default");
  } else if(output.tag!=="Ty" || ret.span.hi!==sig.span.hi)throw Error("type");
  for(const stmt of block.stmts)show(name.name,stmt);
  console.log(block.stmts.length,p.approx_token_stream_pos(),p.token.span.lo,p.token.span.hi);
}
function readLiteral(k:TokenKindValue){
 if(typeof k==="object" && "value" in k && k.tag===K.Literal) return k.value.symbol;
 throw Error("literal");
}
function show(name:string,stmt:Stmt) {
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
  console.log(name,id.name,readLiteral(tok.kind),span.lo,span.hi);
}

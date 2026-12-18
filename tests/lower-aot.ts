import {DEFAULT_EDITION} from "../output/rustc_span/src/edition.partial";
import {LoweringContext} from "../output/rustc_ast_lowering/src/format.partial";
import {TyCtxt} from "../src/lowering";
import {FormatArguments,FormatArgsPiece} from "../output/rustc_ast/src/format.partial";
import {LitKind} from "../output/rustc_ast/src/token.partial";
const text=String(await new Response(Bun.stdin).text());
const span={lo:0,hi:Buffer.byteLength(text),edition:DEFAULT_EDITION};
const lower=new LoweringContext(new TyCtxt(),{def_id:{local_def_index:1}});
const lowered=lower.lower_format_args(span,{span,template:[FormatArgsPiece.Literal(text)],arguments:FormatArguments.new(),uncooked_fmt_str:[LitKind.Str,text],is_source_literal:false});
if(lowered.tag!=="Call" || lowered.callee.kind.tag!=="Path")throw Error("HIR call");
const path=lowered.callee.kind.path;
if(path.tag!=="TypeRelative" || path.ty.kind.tag!=="Path")throw Error("HIR path");
const base=path.ty.kind.path;
if(base.tag!=="Resolved" || base.resolved.res.tag!=="Def")throw Error("HIR type");
console.log(String(base.resolved.res.id),String(path.segment.ident.name));
if(!Array.isArray(lowered.args))throw Error();
for(const param of lowered.args){
  if(param.kind.tag!=="Lit")throw Error("HIR argument");
  console.log(String(param.kind.literal.node.first));
}

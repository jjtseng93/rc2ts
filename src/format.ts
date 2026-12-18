import {LitKind,type Token} from "../output/rustc_ast/src/token.partial";
import {literal} from "./token-literal";
export {type ExtCtxt} from "./expand";
export {type TokenStream} from "../output/rustc_ast/src/tokenstream.partial";
export {type Expr} from "../output/rustc_ast/src/ast.partial";
export {FormatArguments,FormatArgumentKind} from "../output/rustc_ast/src/format.partial";
export {Box,type bool,type PResult} from "./ast";
export {exp,token,Span} from "./quoted";
export {looks} from "./parse-cursor";

export function string_literal(kind:Token["kind"]){
  const lit=literal(kind);
  return lit!==null && (lit.kind===LitKind.Str || typeof lit.kind==="object" && lit.kind.tag===LitKind.StrRaw);
}
export function invalid(msg:string):never {throw SyntaxError(msg);}
export {tag} from "./parse-compat";
export {FormatArgsPiece,type FormatArgs} from "../output/rustc_ast/src/format.partial";
export {expr_to_spanned_string,type ExprToSpannedString} from "../output/rustc_builtin_macros/src/util.partial";
export * as parse from "../output/rustc_parse_format/src/lib.partial";
export {ExpandResult,Ok,type ErrorGuaranteed,type Result} from "./builtin";
export {Vec} from "./compat";
export {String,Symbol} from "./literal";
import {String as RustString} from "./literal";
export function format(pattern:string,s:string){
  const buf=RustString.new();
  buf.push_str(pattern.replace("{}",()=>s));
  return buf;
}
import type {Span as SourceSpan} from "./parse-compat";
export function from_inner(span:SourceSpan,inner:{start:number,end:number}){
  return {lo:Number(span.lo)+Number(inner.start),hi:Number(span.lo)+Number(inner.end)};
}
type FormatDiagnostic={span:SourceSpan,note_:{note:string}|null,label_:null,sugg_:null,desc:string,label1:string};
export const diagnostics={
  error(d:FormatDiagnostic){return SyntaxError(d.desc+" at "+d.span.lo+(d.note_?" — "+d.note_.note:""));},
  InvalidFormatString(d:FormatDiagnostic){return d;},
  InvalidFormatStringNote(d:{note:string}){return d;}
};
export function report_missing_placeholders(unused:{span:SourceSpan,named:boolean}[],macro_call:SourceSpan):never {
  throw SyntaxError("unused format argument at "+unused[0].span.lo);
}
export const InnerSpan={new(start:number,end:number){return {start,end};}};
export function as_str(s:string){return String(s);}
export {ExprKind} from "../output/rustc_ast/src/ast.partial";
export {MacEager,type MacResult as MacroExpanderResult} from "../output/rustc_expand/src/base.partial";

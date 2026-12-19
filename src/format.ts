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
import {Span,type Span as SourceSpan} from "./parse-compat";
export function from_inner(span:SourceSpan,inner:{start:number,end:number}){
  return Span.with_root_ctxt(Number(span.lo)+Number(inner.start),Number(span.lo)+Number(inner.end));
}
type FormatDiagnostic={span:SourceSpan,note_:{note:string}|null,label_:null,sugg_:null,desc:string,label1:string};
export const diagnostics={
  FormatUnusedArg(d:{span:SourceSpan,macro_call:SourceSpan,named:boolean}){
    return {span:d.span,message:"unused format argument"+(d.named?" (named)":"")};
  },
  FormatUnusedArgs(d:{fmt:SourceSpan,unused:SourceSpan[],unused_labels:{span:SourceSpan,message:string}[],macro_call:SourceSpan}){
    return {span:d.fmt,message:"unused format arguments at bytes "+d.unused.map(s=>s.lo).join(", ")};
  },
  FormatUnknownTraitSugg(s:{span:SourceSpan,fmt:string,trait_name:string}){return s;},
  FormatUnknownTrait(d:{span:SourceSpan,ty:string,suggs:{fmt:string,trait_name:string}[]}){
    let choices="";
    for(const s of d.suggs)choices+=(choices?", ":"")+s.fmt+" ("+s.trait_name+")";
    return SyntaxError("unknown format trait "+d.ty+" at byte "+d.span.lo+(choices?" — "+choices:""));
  },
  error(d:FormatDiagnostic){return SyntaxError(d.desc+" at "+d.span.lo+(d.note_?" — "+d.note_.note:""));},
  InvalidFormatString(d:FormatDiagnostic){return d;},
  InvalidFormatStringNote(d:{note:string}){return d;}
};
export const InnerSpan={new(start:number,end:number){return {start,end};}};
export function as_str(s:string){return String(s);}
export {ExprKind} from "../output/rustc_ast/src/ast.partial";
export {MacEager,type MacResult as MacroExpanderResult} from "../output/rustc_expand/src/base.partial";
export {FormatArgPositionKind,FormatTrait,FormatCount,FormatAlignment,FormatSign,FormatDebugHex,type FormatArgPosition} from "../output/rustc_ast/src/format.partial";
export {type Range} from "./parse-format";
export {type usize,type Option,Err,Ok as indexOk} from "./compat";
export {Ident} from "./quoted";

// usize indexes into the argument vector. TypedArray.sort is numeric.
export function indices(values:number[]):Uint32Array{
  const indexes=new Uint32Array(values.length);
  for(let i=0;i<values.length;i++)indexes[i]=values[i];
  return indexes;
}
export function dedup(values:Uint32Array){
  let n=0;
  for(let i=0;i<values.length;i++){
    if(!n || values[i]!==values[n-1])values[n++]=values[i];
  }
  return values.subarray(0,n);
}

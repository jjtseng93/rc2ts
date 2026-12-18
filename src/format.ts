import {LitKind,type Token} from "../output/rustc_ast/src/token.partial";
import {literal} from "./token-literal";
export {type ExtCtxt} from "./expand";
export {type TokenStream} from "../output/rustc_ast/src/tokenstream.partial";
export {type Expr} from "../output/rustc_ast/src/ast.partial";
export {FormatArguments,FormatArgumentKind} from "../output/rustc_ast/src/format.partial";
export {type Box,type bool,type PResult} from "./ast";
export {exp,token,Span} from "./quoted";
export {looks} from "./parse-cursor";

export function string_literal(kind:Token["kind"]){
  const lit=literal(kind);
  return lit!==null && (lit.kind===LitKind.Str || typeof lit.kind==="object" && lit.kind.tag===LitKind.StrRaw);
}
export function invalid(msg:string):never {throw SyntaxError(msg);}
export {tag} from "./parse-compat";

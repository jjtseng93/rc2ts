import type {Span as SourceSpan} from "./parse-compat";
import {Expr,type Block,type BlockCheckMode as Mode,type AttrVec} from "../output/rustc_ast/src/ast.partial";
export {type AttrVec,Expr,ExprKind,MacCall} from "../output/rustc_ast/src/ast.partial";
export {DUMMY_NODE_ID,Span,type ThinVec,Ok,unsupported,type PResult} from "./ast";
export {TokenKind as token} from "../output/rustc_ast/src/token.partial";
export {Parser,PathStyle} from "../output/rustc_parse/src/parser/path.partial";
export {exp,TokenType} from "../output/rustc_parse/src/parser/token_type.partial";
export {parseElement} from "./parse-element";
export type Box<T>=T;
export const Box=class {
  static new(value:Expr):Expr {
    return new Expr(value.id,value.kind,value.span,value.attrs,value.tokens);
  }
};
export {BlockCheckMode,type Label} from "../output/rustc_ast/src/ast.partial";
export type {Option} from "./compat";
// rustc splits impl Parser across siblings. The statement parser provides
// this method when the concrete parser is constructed.
export interface BlockParser {
  parse_outer_attributes(): import("./attr").AttrWrapper;
  parse_block_common(lo:SourceSpan,mode:Mode,header:SourceSpan|null):{attrs:AttrVec,block:Block};
}
export {literal} from "./token-literal";
export {Lit} from "../output/rustc_ast/src/token.partial";
export {UnOp} from "../output/rustc_ast/src/ast.partial";

export {type BinOp,type AssignOp,bin_is_comparison} from "../output/rustc_ast/src/ast.partial";
export {AssocOp,Fixity,type ExprPrecedence} from "../output/rustc_ast/src/util/parser.partial";
export {Trailing,SeqSep} from "../output/rustc_parse/src/parser/mod.partial";
export {kw} from "../output/rustc_span/src/symbol.partial";
export {LitKind} from "../output/rustc_ast/src/token.partial";
export {type Spanned} from "./ast";
export function respan<T>(span:SourceSpan,node:T){return {span,node};}
class Limit<T> {
  constructor(readonly value:T,readonly excluded:boolean){}
}
export type Bound<T>=Limit<T>|null;
export const Bound={
  Unbounded:null,
  Included<T>(value:T){return new Limit(value,false);},
  Excluded<T>(value:T){return new Limit(value,true);}
};
export {tag} from "./token-compat";
// Preserve the (Span, ExprKind) pair as a known class across recursive calls.
export class Unary {
  constructor(readonly span:SourceSpan,readonly kind:Expr["kind"]){}
}
export * as control from "./control";

import type {Span as SourceSpan} from "./parse-compat";
import {Expr,type Block,type BlockCheckMode as Mode,type AttrVec} from "../output/rustc_ast/src/ast.partial";
export {type AttrVec,Expr,ExprKind,MacCall} from "../output/rustc_ast/src/ast.partial";
export {DUMMY_NODE_ID,Span,type ThinVec,Ok,unsupported,type PResult} from "./ast";
export {TokenKind as token} from "../output/rustc_ast/src/token.partial";
export {Parser,PathStyle} from "../output/rustc_parse/src/parser/path.partial";
export {exp} from "../output/rustc_parse/src/parser/token_type.partial";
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
  parse_block_common(lo:SourceSpan,mode:Mode,header:SourceSpan|null):{attrs:AttrVec,block:Block};
}
export {literal} from "./token-literal";
export {type Lit} from "../output/rustc_ast/src/token.partial";
export {UnOp} from "../output/rustc_ast/src/ast.partial";

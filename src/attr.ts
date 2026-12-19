import type * as ast from "../output/rustc_ast/src/ast.partial";
import {TokenKind, type TokenKindValue, type CommentKind} from "../output/rustc_ast/src/token.partial";
import {Triple} from "./parse-compat";

export * as ast from "../output/rustc_ast/src/ast.partial";
export {mk_doc_comment} from "../output/rustc_ast/src/attr/mod.partial";
export {Parser} from "../output/rustc_parse/src/parser/expr.partial";
export {type PResult, Ok} from "./ast";
export {Some, None} from "./compat";

// The non-capturing parser unwraps attrs directly. start_pos counts token bumps.
export type AttrWrapper={attrs:ast.AttrVec,start_pos:number};
// Keep the tuple match and its payload read together for Bun Native AOT.
type DocArm=(comment_kind:CommentKind,attr_style:ast.AttrStyle,data:string)=>ast.Attribute|null;
export const token={
  DocComment(kind:TokenKindValue,arm:DocArm) {
    if(kind instanceof Triple && kind.tag===TokenKind.DocComment)
      return arm(kind.left,kind.middle,kind.right);
    return null;
  },
};

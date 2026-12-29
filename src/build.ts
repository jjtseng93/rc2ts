export * as ast from "./expand-ast";
export {ExtCtxt as Base} from "../output/rustc_expand/src/base.partial";
export {Path,UnOp,BlockCheckMode} from "../output/rustc_ast/src/ast.partial";
export {Ident,Span,type ThinVec,thin_vec} from "./ast";
export {kw} from "../output/rustc_span/src/symbol.partial";
export {Box,None,Vec as AttrVec,type Symbol} from "./compat";
import {Lit,LitKind} from "../output/rustc_ast/src/token.partial";
export const token:{Lit:typeof Lit;Bool:LitKind.Bool}={Lit,Bool:LitKind.Bool};
export type {bool} from "./compat";

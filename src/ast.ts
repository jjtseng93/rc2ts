export {Ident,Span} from "./parse-compat";
export type {bool,Box,Option} from "./compat";
export type {Attribute,BlockCheckMode,Const,CoroutineMarker,Defaultness,EiiImpl,Extern,FnContract,
  FnRetTy,GenericArgs,Generics,ItemKind,Pat,Safety,StmtKind,Ty,Visibility} from "../output/rustc_ast/src/ast.types";

export type ThinVec<T>=T[];
export function thin_vec<T>(value:T):ThinVec<T> { return [value]; }
export type NodeId=number;
// NodeId::MAX uses the default upper bound from rustc_index_macros::newtype.
export const DUMMY_NODE_ID:NodeId=0xffff_ff00;
declare const lazy:unique symbol;
export type LazyTokenStream={readonly [lazy]:true};

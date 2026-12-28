// Match the original pair/quad representation. Group contents never count
// as a single keyword, even if their inner stream has exactly one token.
import {primary_span} from "./host-diagnostics";
import {Pair} from "./stream";
import type {TokenTree as Tree} from "../output/rustc_ast/src/tokenstream.partial";
import type {Span} from "./token-compat";
export type {Span};
export {TokenStream} from "../output/rustc_ast/src/tokenstream.partial";
export {DummyResult,ExpandResult,ExtCtxt,MacEager,type MacroExpanderResult} from "../output/rustc_expand/src/base.partial";
export {kw,sym} from "../output/rustc_span/src/symbol.partial";
export type TokenTree=Tree;
export const TokenTree={
  asToken(tree:Tree|null){
    return tree instanceof Pair?{token:tree.first,spacing:tree.second}:null;
  },
};
export const diagnostics={primary_span};
export {Delimiter} from "../output/rustc_ast/src/token.partial";
export type {Expr,MacCall,Path} from "../output/rustc_ast/src/ast.partial";

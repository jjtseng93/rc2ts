// Shared representations of the upstream parser's token pairs, delimited
// trees and result values. Syntax errors follow the translated parser.
import type {TokenTree as Tree,TokenStream} from "../output/rustc_ast/src/tokenstream.partial";
import {Pair} from "./stream";
export {Parser} from "../output/rustc_parse/src/parser/item.partial";
export {ForceCollect,Trailing} from "../output/rustc_parse/src/parser/mod.partial";
export {exp} from "../output/rustc_parse/src/parser/token_type.partial";
export {Ok} from "./stream";
export type {PResult} from "./ast";
export type {AttrVec} from "../output/rustc_ast/src/ast.partial";
export type TokenTree=Tree;
export const TokenTree={
  Token:Pair,
  Delimited(tree:Exclude<Tree,Pair<unknown,unknown>>):TokenStream{return tree.fourth;}
};
export function matches(kind:{tag:string},...patterns:readonly string[]){
  return patterns.includes(kind.tag);
}

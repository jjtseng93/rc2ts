export * as ast from "../output/rustc_ast/src/ast.partial";
export {type NodeId} from "./ast";
export {type Features,exp,Parser,Session,Edition,Ident,Span,type Vec,token} from "./quoted";
export {Locs} from "./mbe";
export * as rustc_parse from "../output/rustc_parse/src/lib.partial";
export * as mbe from "../output/rustc_expand/src/mbe.partial";
export * as macro_parser from "../output/rustc_expand/src/mbe/macro_parser.partial";
export {MatcherLoc} from "../output/rustc_expand/src/mbe/macro_parser.partial";
export {RulePart,parse_one_tt} from "../output/rustc_expand/src/mbe/quoted.partial";

// No diagnostic recovery or dummy expansion in this compiler path.
export function dummy_syn_ext(error=new SyntaxError("invalid macro rule")):never {throw error;}
export function check_emission(error:SyntaxError|null) {if(error)throw error;}
import {DelimSpan} from "./mbe";
export function span(dspan:DelimSpan) {
  if(!(dspan instanceof DelimSpan))throw TypeError("missing delimiter span");
  return dspan.entire();
}

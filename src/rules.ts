import {DelimSpan} from "./mbe";
import {Parser} from "./quoted";
import {Recovery} from "../output/rustc_parse/src/parser/mod.partial";
import {MACRO_ARGUMENTS} from "../output/rustc_parse/src/lib.partial";
import type {ParseSess,Span} from "./parse-compat";
import type {TokenStream} from "../output/rustc_ast/src/tokenstream.partial";
import type {NamedMatches} from "./matcher";
import type {TokenTree} from "../output/rustc_expand/src/mbe.partial";
import {fallback} from "../output/rustc_span/src/hygiene.partial";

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
export function span(dspan:DelimSpan) {
  if(!(dspan instanceof DelimSpan))throw TypeError("missing delimiter span");
  return dspan.entire();
}
export {tag} from "./mbe";

export {Cow,NamedParseResult} from "./matcher";
export {TtParser} from "../output/rustc_expand/src/mbe/macro_parser.partial";
export {Some,None,type usize,type Option} from "./compat";
export {Recovery,type ParseSess,type TokenStream};
export type ErrorGuaranteed=SyntaxError;
export type Result<T,E>=T|E;
export type MatchResult={i:number,named_matches:NamedMatches};
export enum CanRetry {Yes}
export function Ok(i:number,named_matches:NamedMatches|null):MatchResult{
  if(!named_matches)throw Error("missing bindings");
  return {i,named_matches};
}
export function Err(retry:CanRetry){return retry;}
export function tree_span(rhs:TokenTree):Span {
  switch(rhs.tag){
    case "Token":return rhs.token.span;
    case "Delimited":case "Sequence":return span(rhs.dspan);
    case "MetaVar":return rhs.span;
    case "MetaVarDecl":return rhs.decl.span;
  }
}
export function parser_from_cx(psess:ParseSess,tts:TokenStream,recovery:Recovery){
  return {fresh(){
    const p=Parser.new(psess,tts,MACRO_ARGUMENTS);
    p.recovery=recovery;
    return p;
  }};
}

export {DUMMY_NODE_ID} from "./ast";
export type Transparency=import("../output/rustc_span/src/hygiene.partial").Transparency;
export const Transparency={fallback};

export type {ExtCtxt} from "./expand";
export {AstFragment,AstFragmentKind,ensure_complete_parse,parse_ast_fragment,name} from "../output/rustc_expand/src/expand.partial";
export {Triple} from "./token-compat";

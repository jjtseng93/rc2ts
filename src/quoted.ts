export {Ident,Span,Token,NonterminalKind,DelimSpan,DelimSpacing,type Delimiter,type Vec,type Option} from "./mbe";
export {IdentKind,TokenKind as token,open_delim,close_delim,is_delim} from "../output/rustc_ast/src/token.partial";
export {Parser} from "../output/rustc_parse/src/parser/item.partial";
export {exp} from "../output/rustc_parse/src/parser/token_type.partial";
export {Edition} from "../output/rustc_span/src/edition.partial";
export {kw} from "../output/rustc_span/src/symbol.partial";
export {Session} from "./interface";
export {TokenPair} from "./token-compat";
export {Quad} from "./stream";
export {None,debug_assert} from "./compat";
export type Features=null;
export function invalid():never {throw SyntaxError("invalid macro rule");}

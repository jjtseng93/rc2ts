// Reuse the token layout and span arithmetic of the translated parser.
// The context is supplied by the caller and retains its diagnostic sink.
export type {Lexer} from "../output/rustc_parse/src/lexer/mod.partial";
export {TokenKind as token,IdentKind,type TokenKindValue} from "../output/rustc_ast/src/token.partial";
export {kw} from "../output/rustc_span/src/symbol.partial";
export {TokenPair,Span,BytePos,utf8} from "./token-compat";
export {Chars,type Option,type str,type char,type usize} from "./compat";
export type static_str=import("./compat").str<"static">;
export const Pos={from_usize(n:number){return n>>>0;}};
export {TokenStream} from "../output/rustc_ast/src/tokenstream.partial";
export {TokenKind} from "../output/rustc_ast/src/token.partial";
export {Some,None} from "./compat";
export {DUMMY_SP} from "./token-compat";
export {assert_eq} from "./std-deep";
export {Token} from "../output/rustc_ast/src/token.partial";
export {Pair} from "./stream";
export {tag} from "./token-compat";

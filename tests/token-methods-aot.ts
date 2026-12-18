import { InvisibleOrigin, as_open_token_kind, as_close_token_kind, is_delim, skip, Token, TokenKind as K, IdentKind, Delimiter, open_delim, close_delim, is_punct, glue } from "../output/rustc_ast/src/token.partial";

const a={lo:1,hi:2}, b={lo:2,hi:3};
const first=Token.new(K.Minus,a), second=Token.new(K.Gt,b);
const joined=glue(first,second);
if (!joined || joined.kind!==K.RArrow || joined.span.hi!==3) throw Error("glue");
if (glue(second,first)!==null || !is_punct(first) || is_punct(Token.new(K.OpenBrace,a))) throw Error("punct");
if (open_delim(K.OpenBrace)!==Delimiter.Brace || close_delim(K.CloseParen)!==Delimiter.Parenthesis) throw Error("delim");
const ident=Token.new({tag:K.Ident,first:"名字",second:IdentKind.Normal},b);
const lifetime=glue(Token.new(K.SingleQuote,a),ident);
if (!lifetime) throw Error("lifetime");
const k=lifetime.kind;
if (typeof k!=="number" && k.tag===K.Lifetime) console.log(k.first,joined.kind);
else throw Error("kind");
if(!is_delim(as_open_token_kind(Delimiter.Brace)) || as_close_token_kind(Delimiter.Bracket)!==K.CloseBracket) throw Error("conversion");
if(skip(Delimiter.Parenthesis) || !skip({tag:Delimiter.Invisible,value:InvisibleOrigin.ProcMacro})) throw Error("skip");

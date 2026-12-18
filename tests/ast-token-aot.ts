import { Token,TokenKind as K,IdentKind,Lit,LitKind } from "../output/rustc_ast/src/token.partial";

const text=String(await new Response(Bun.stdin).text());
const span={lo:0,hi:Buffer.byteLength(text)};
const ident=Token.new({tag:K.Ident,first:text,second:IdentKind.Normal},span);
const literal=Token.new({tag:K.Literal,value:Lit.new(LitKind.Str,text,null)},span);
const a=ident.kind,b=literal.kind;
if (typeof a==="number" || a.tag!==K.Ident || a.first!==text || a.second!==IdentKind.Normal) throw Error("ident");
if (typeof b==="number" || b.tag!==K.Literal || b.value.symbol!==text || b.value.kind!==LitKind.Str) throw Error("literal");
console.log(a.first,b.value.symbol,literal.span.hi);

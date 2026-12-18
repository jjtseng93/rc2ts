import {MetaItem,escape_string_symbol} from "../output/rustc_ast/src/util/literal.partial";
import {Lit,LitKind} from "../output/rustc_ast/src/token.partial";
const text=String(await new Response(Bun.stdin).text());
const symbol=escape_string_symbol(text);
const item=MetaItem.from_token_lit(Lit.new(LitKind.Str,symbol,null),{lo:0,hi:Buffer.byteLength(symbol)});
if(item.kind.first!==text)throw Error("round trip");
console.log(symbol);

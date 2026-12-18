import {Parser,ParseMode} from "../output/rustc_parse_format/src/lib.partial";
const text=String(await new Response(Bun.stdin).text());
const parser=Parser.new(text,null,null,false,ParseMode.Format);
let result="";
for(let piece; (piece=parser.next());)result+=piece.data;
if(parser.errors.length)throw SyntaxError(parser.errors[0].description);
console.log(result);

import {highlight,Highlighter} from "../output/rustc_driver_impl/src/highlighter";

function run(source:string){
  const bytes=[1];
  if(!highlight(source,bytes).ok)throw Error("write");
  const highlighter=Highlighter.new();
  if(!highlighter.highlight_rustc_lexer("fn",bytes).ok)throw Error("first write");
  if(!highlighter.highlight_rustc_lexer(" 藍天",bytes).ok)throw Error("second write");
  console.log(bytes.join(","));
}
run(await new Response(Bun.stdin).text());

import {entrypoint,WIDTH} from "../output/rustc_errors/src/markdown/term";
import type {MdStream,MdTree} from "../output/rustc_errors/src/markdown/mod.MdStream.input";
import {highlight} from "../output/rustc_driver_impl/src/highlighter";
import {Vec} from "../src/host-term";
function node(kind:MdTree["kind"],txt="",n=0,stream:MdStream=[]):MdTree{
  return {kind,txt,n,stream,disp:txt,link:"url",lang:null,id:null};
}
function run(txt:string){
  const stream:MdStream=[
    node("LineBreak"),node("Heading","",1,[node("Strong",txt)]),node("PlainText",txt),
    node("Strikethrough",txt),node("Emphasis",txt),node("Link",txt),node("CodeBlock",txt),
    node("OrderedListItem","",2,[node("CodeInline",txt)]),node("UnorderedListItem"),
    node("HorizontalRule"),node("ParagraphBreak")
  ];
  const buf=new Vec<number>();
  WIDTH.set(30);
  if(!entrypoint(stream,buf,null).ok)throw Error("plain");
  if(!entrypoint(stream,buf,(t,b)=>highlight(t,b.data)).ok)throw Error("highlight");
  console.log(buf.data.join(","));
}
run(await new Response(Bun.stdin).text());

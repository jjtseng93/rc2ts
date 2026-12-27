import {beautify_doc_string,may_have_doc_links} from "../output/rustc_ast/src/util/comments";
import {CommentKind} from "../output/rustc_ast/src/token.units-CommentKind";

for(const text of ["","[doc]","\r\n * 😀\r\n ** 太陽\r\n"," ***\n * 🦀\n","\n\t* a\n\t* b\n","a\n *\n"]){
  console.log(may_have_doc_links(text),JSON.stringify(beautify_doc_string(text,CommentKind.Block)),
    JSON.stringify(beautify_doc_string(text,CommentKind.Line)));
}

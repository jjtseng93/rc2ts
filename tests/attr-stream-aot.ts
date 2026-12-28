import {ExpandRequires,ExpandEnsures} from "../output/rustc_builtin_macros/src/contracts";
import {Spacing,Ident,kw,token,Pair,Quad,type Span} from "../output/rustc_builtin_macros/src/contracts.imports";
import {Lexer} from "../output/rustc_parse/src/lexer/tokentrees.partial";
import {Cursor,FrontmatterAllowed} from "../output/rustc_lexer/src/lib";
import {ParseSess} from "../src/parse-compat";

const sp:Span={lo:4,hi:18};
class Context {
  sess=this;
  dcx(){return this;}
  with_def_site_ctxt(span:Span){return {lo:span.lo,hi:span.hi,def_site:55};}
  span_err(span:Span,message:string){console.log(span.lo,message);return SyntaxError(message);}
}
function trees(text:string){
  const lexer=new Lexer(new ParseSess(),0,0,text,Cursor.new(text,FrontmatterAllowed.Yes),null);
  return lexer.lex_token_trees(false).tts;
}
const cx=new Context(),arg=trees('label("🦀")'),req=new ExpandRequires(),post=new ExpandEnsures();
function check(source:string,end:boolean,position:number){
  const input=trees(source),out=end?post.expand(cx,sp,arg,input):req.expand(cx,sp,arg,input);
  if(!out.ok)throw out.error;
  const key=out.value.get(position),clause=out.value.get(position+1),last=out.value.get(position+2);
  if(!(key instanceof Pair)||!(clause instanceof Quad))throw Error("expected a token and delimited group");
  const word=key.first.ident();
  if(!word||key.second!==Spacing.Joint||clause.delim!==token.Delimiter.Brace||clause.tts!==arg||clause.span.open!==sp||
    clause.span.close!==sp||clause.spacing.open!==Spacing.JointHidden||clause.spacing.close!==Spacing.JointHidden)throw Error("lost tree payload");
  console.log(word.id.name,key.first.span.def_site,out.value.len()-input.len(),last instanceof Pair&&last.first.is_ident_named(kw.Where));
}
check("pub fn foo() {}",false,4);
check("fn foo() where T: Copy {}",true,3);
const original=trees("fn foo() {}");
const no=trees("");
const first=post.expand(cx,sp,no,original);
if(!first.ok)throw first.error;
console.log(first.value===original);
const second=req.expand(cx,sp,no,original);
if(!second.ok)throw second.error;
console.log(second.value===original);
for(const input of ["struct Example;","async fn x() {}","gen fn x() {}","fn","fn foo();","fn foo() where T: Copy;"]){
  const result=req.expand(cx,sp,arg,trees(input));
  if(result.ok)throw Error("unexpected expansion");
}
for(const name of [kw.Fn,kw.Underscore,kw.SelfLower,"單字🦀"]){
  const id=Ident.new(name,sp);
  console.log(name,id.is_raw_guess(),token.Token.from_ast_ident(id).ident()?.kind===token.IdentKind.Raw);
}

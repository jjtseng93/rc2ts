import {Crate} from "../output/rustc_ast/src/ast.partial";
import {Session,CompilerInput} from "../src/interface";
import {parse} from "../output/rustc_interface/src/passes.partial";

const [,,path]=process.argv;
const input=path ? CompilerInput.File(String(path)) : CompilerInput.Str("<stdin>",String(await new Response(Bun.stdin).text()));
const sess=new Session({input});
const krate=await parse(sess);
if(!(krate instanceof Crate))throw Error("crate");
if(sess.psess.diagnostics.length)throw Error("parse error");
for(const item of krate.items) {
  if(item.kind.tag!=="Fn")throw Error("function");
  const fn=item.kind.item;
  console.log(fn.ident.name,item.span.lo,item.span.hi);
}

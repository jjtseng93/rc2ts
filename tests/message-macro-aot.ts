import {TokenStream,Span,Level} from "../src/host-api";
import {msg_macro} from "../output/rustc_macros/src/diagnostics/msg_macro";
import {decodeRustString} from "../src/unescape";

const prefix="rustc_errors::DiagMessage::Inline(std::borrow::Cow::Borrowed(";
function run(source:string,column:number){
  const span=new Span(column);
  const out=msg_macro(new TokenStream(source,span));
  if(!out.source.startsWith(prefix+'"')||!out.source.endsWith('"))'))throw Error(out.source);
  const value=decodeRustString(out.source.slice(prefix.length+1,-3));
  for(const diag of span.diagnostics){
    if(diag.level!==Level.Error||diag.span!==span)throw Error("location");
  }
  return {value,issues:span.diagnostics};
}
const text="測試🦀👩🏽‍💻e\u0301 \n    \"字串\"";
const good=run('/* 你好 */ r##"'+text+'"##',5);
if(good.value!==text||good.issues.length)throw Error("raw text");
const cooked=run('"Rust \\u{1f980} \\\\ \u03B8..."',1);
if(cooked.value!=="Rust 🦀 \\ θ..."||cooked.issues.length)throw Error("cooked text");
if(run('"x\\n { found data }"',11).issues.length)throw Error("selects");
const wrong=run('"Fault\\n x."',4);
if(wrong.issues.length!==2||!wrong.issues[0].message.includes("uppercase letter")||
   !wrong.issues[1].message.endsWith("1 < 3"))throw Error("diagnostic order");
if(!run('"Σ"',1).issues[0].message.includes("uppercase"))throw Error("Unicode uppercase");
if(!run('"x\\n  y"',1).issues[0].message.endsWith("multiple of 4 spaces"))throw Error("indent");
if(!run('"x."',1).issues[0].message.includes("period"))throw Error("period");
if(!run('"\\u{2002}"',1).issues[0].message.includes("must not be empty"))throw Error("whitespace");
for(const input of ["","1","'x'","b\"字\"","\"a\" \"b\"","name"]){
  if(!msg_macro(new TokenStream(input)).source.startsWith("::core::compile_error!"))throw Error(input);
}
const first=new TokenStream('"word."'),second=new TokenStream('"next"');
msg_macro(first);
msg_macro(second);
if(first.span.diagnostics.length!==1||second.span.diagnostics.length)throw Error("separate call sites");

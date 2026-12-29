import {Err} from "../src/compat";
import {DiagnosticDeriveError as E,span_err,throw_span_err,throw_invalid_attr,invalid_attr,_throw_err} from "../output/rustc_macros/src/diagnostics/error";
import {Meta,Span,syn,type Diagnostic} from "../src/host-api";
import {msg_macro} from "../output/rustc_macros/src/diagnostics/msg_macro";
import {TokenStream} from "../src/host-api";
class Ident {
  constructor(private readonly text:string){}
  to_string(){return this.text;}
}
class Attr {
  constructor(readonly meta:Meta,readonly source:Span,readonly global:boolean){}
  span(){return this.source;}
  path():syn.Path{
    return {leading_colon:this.global?"::":null,segments:[{ident:new Ident("r#mod")},{ident:new Ident("語言")}]};
  }
}
const location=new Span(8);
const e=E.from(syn.Error.new(location,"消息🦀"));
const err=E.to_compile_error(e);
console.log(err.span===location,err.source);
// The expansion returns from its enclosing function before the trailing
// expression. Accepting a borrowed attribute must not change the span.
function check(attr:Attr){
  if(attr.source===location){
    let diag=invalid_attr(attr);
    return Err(_throw_err(diag,(d:Diagnostic)=>d));
  }
  throw Error("not reached");
}
for(const kind of [Meta.Path,Meta.NameValue,Meta.List]){
  const attr=new Attr(kind,location,kind===Meta.Path);
  const emitted=check(attr);
  if(emitted.ok||emitted.error!==E.ErrorHandled)throw Error("already emitted");
}
_throw_err(span_err(location,"help"),d=>span_err(d.span,d.message));
span_err(location,"🦀").emit();
for(const d of location.diagnostics)console.log(d.message);
console.log(E.to_compile_error(E.ErrorHandled).source);
console.log(throw_span_err("cx.span","fmt!(x,y)").trim());
console.log(throw_invalid_attr("a","|d| d").replace(/\s+/g," ").trim());
const t=new TokenStream('"message."');
msg_macro(t);
console.log(t.span.diagnostics.length);

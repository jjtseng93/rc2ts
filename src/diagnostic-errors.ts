import {read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {localExpressionArms} from "./macro-transcribers";
import {stringToken} from "./record-code";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";
import {visitorSource} from "./visitor-source";

function grammar(t:Row){
  return {a:read(t,`#[derive(Debug)]
pub(crate) enum @DiagnosticDeriveError {
    SynError(SynError),
    ErrorHandled,
}
impl @DiagnosticDeriveError {
    pub(crate) fn to_compile_error(self) -> TokenStream {
        match self {
            @DiagnosticDeriveError::SynError(@e) => @e.to_compile_error(),
            @DiagnosticDeriveError::ErrorHandled => {
                quote! {
                    { unreachable!(); }
                }
            }
        }
    }
}
impl From<SynError> for @DiagnosticDeriveError {
    fn from(@e: SynError) -> Self {
        @DiagnosticDeriveError::SynError(@e)
    }
}
pub(crate) fn @_throw_err(
    diag: Diagnostic,
    @f: impl FnOnce(Diagnostic) -> Diagnostic,
) -> @DiagnosticDeriveError {
    @f(diag).emit();
    @DiagnosticDeriveError::ErrorHandled
}
fn @path_to_string(path: &syn::Path) -> String {
    let mut @out = String::new();
    for (i, @segment) in path.segments.iter().enumerate() {
        if i > 0 || path.leading_colon.is_some() {
            @out.push_str("::");
        }
        @out.push_str(&@segment.ident.to_string());
    }
    @out
}
#[must_use]
pub(crate) fn @span_err<T: Into<String>>(span: impl MultiSpan, msg: T) -> Diagnostic {
    Diagnostic::spanned(span, Level::Error, format!(@@prefix, msg.into()))
}
macro_rules! @throw_span_err @@throw_span_err_body
pub(crate) use @throw_span_err;
pub(crate) fn @invalid_attr(attr: &Attribute) -> Diagnostic {
    let span = attr.span().unwrap();
    let path = @path_to_string(attr.path());
    match attr.meta {
        Meta::Path(_) => @span_err(span, format!(@@word)),
        Meta::NameValue(_) => @span_err(span, format!(@@value)),
        Meta::List(_) => @span_err(span, format!(@@list)),
    }
}
macro_rules! @throw_invalid_attr @@throw_invalid_attr_body
pub(crate) use @throw_invalid_attr;`)};
}

export function diagnosticErrors(tokens:Row,resolve:ResolveUse,source:string){
  if(!resolve.recordIndex||!["MultiSpan","SynError","macro_rules","ErrorHandled","to_compile_error"].every(k=>tokens.includes(k)))return;
  const {a,d,emit,notes}=visitorSource(tokens,grammar);
  const s=resolve.recordIndex().scope;
  const imports=["proc_macro::Diagnostic","proc_macro::Level","proc_macro::MultiSpan","proc_macro2::TokenStream","quote::quote",
    "syn::spanned::Spanned","syn::Attribute","syn::Error","syn::Meta"];
  need(!d.modules.length&&d.uses.length===imports.length,"diagnostic imports");
  for(const [i,u] of d.uses.entries()){
    const path=imports[i],name=path.split("::").at(-1)!;
    need(!u.vis&&!u.glob&&!u.extern&&u.path.join("::")===path&&u.local===(name==="Error"?"SynError":name),"diagnostic import "+path);
    const found=s.find([u.local]);
    const kinds=["struct","enum","trait","struct","macro","trait","struct","struct","enum"];
    need(found?.name===name&&found.kind===kinds[i],"diagnostic binding");
    if(i<3)need(found.external==="proc_macro::diagnostic::"+name,"diagnostic source");
    else{
      const owner=["proc_macro2","quote","syn::spanned","syn::attr","syn::error","syn::attr"][i-3];
      const version=i===3?"proc-macro2-1.":i===4?"quote-1.":"syn-3.";
      need(found.owner.id===owner&&found.owner.registry?.startsWith(version),"syntax source "+path);
    }
  }
  const path=s.find(["syn","Path"]);
  need(path?.owner.id==="syn::path"&&path.owner.registry?.startsWith("syn-3.")&&path.kind==="struct"&&
    ["format","String","Err","From","Into"].every(n=>s.prelude(n)),"expected path and prelude");
  distinct(["DiagnosticDeriveError","throw_span_err","throw_invalid_attr","_throw_err","invalid_attr","span_err","path_to_string","e","out","segment","f"]
    .map(k=>a[k][0]).concat(d.uses.map(u=>u.local),"span","diag","path","msg","String","attr","i","syn","format","self","error"));
  // A real return in the outer Rust function must remain in the token
  // stream. The smaller arm emits a recursive invocation, never a JS call.
  const span=read(a.throw_span_err_body,`{
    ($@x:expr,$@y:expr)=>{{ @throw_span_err!($@x,$@y,|@d|@d) }};
    ($@x:expr,$@y:expr,$@func:expr)=>{{
      let @diag=@span_err($@x,$@y);
      return Err(crate::@group::@module::@_throw_err(@diag,$@func));
    }};
  }`,a);
  read(a.throw_invalid_attr_body,`{
    ($@arg:expr)=>{{ @throw_invalid_attr!($@arg,|@identity|@identity) }};
    ($@arg:expr,$@decorator:expr)=>{{
      let @diagnostic=crate::@group::@module::@invalid_attr($@arg);
      return Err(crate::@group::@module::@_throw_err(@diagnostic,$@decorator));
    }};
  }`,span);
  for(const fn of ["invalid_attr","_throw_err"]){
    const item=s.find(["crate",span.group[0],span.module[0],a[fn][0]]);
    need(item?.kind==="fn"&&item.owner.id===s.id&&item.name===a[fn][0],"macro helper scope");
  }
  function arms(key:string){return localExpressionArms(source,a[key][0],a[key+"_body"]);}
  function message(key:string,slot:string){
    const text=stringToken(a[key][0]);
    need(text!==undefined&&text.includes(slot)&&!/[{}]/.test(text.replace(slot,"")),"diagnostic template");
    return JSON.stringify(text.replace(slot,"{}"));
  }
  const host="@rc2ts/host";
  return emit`import {Diagnostic,Level,MultiSpan,TokenStream,quote,type expr,Spanned,Attribute,SynError,Meta,SynText as String,syn,format} from "${host}"
export type @DiagnosticDeriveError=SynError|null
export const @DiagnosticDeriveError={
    SynError(@e:SynError){return @e},
    ErrorHandled:null,
    to_compile_error(self:@DiagnosticDeriveError):TokenStream{
        switch(self){
${notes(12,"quote","!")}            case @DiagnosticDeriveError.ErrorHandled:return quote("{ unreachable!(); }")
            default:return self.to_compile_error()
        }
    },
    from(@e:SynError){
        return @DiagnosticDeriveError.SynError(@e)
    }
}
${notes(0,"fn","_throw_err")}export function @_throw_err(diag:Diagnostic,@f:(diag:Diagnostic)=>Diagnostic):@DiagnosticDeriveError{
    @f(diag).emit()
    return @DiagnosticDeriveError.ErrorHandled
}
${notes(0,"fn","path_to_string")}function @path_to_string(path:syn.Path):string{
    let @out=String.new()
    for(const [i,@segment] of path.segments.entries()){
        if(i>0||path.leading_colon!==null){
            @out.push_str("::")
        }
        @out.push_str(@segment.ident.to_string())
    }
    return @out.to_string()
}
${notes(0,"fn","span_err")}export function @span_err<T extends string>(span:MultiSpan,msg:T):Diagnostic{
    return Diagnostic.spanned(span,Level.Error,format(${message("prefix","{}")},msg))
}
${notes(0,"macro_rules","!","throw_span_err")}${arms("throw_span_err")}export {@throw_span_err}
${notes(0,"fn","invalid_attr")}export function @invalid_attr(attr:Attribute):Diagnostic{
    let span=attr.span().unwrap()
    let path=@path_to_string(attr.path())
    switch(attr.meta){
        case Meta.Path:return @span_err(span,format(${message("word","{path}")},path))
        case Meta.NameValue:return @span_err(span,format(${message("value","{path}")},path))
        case Meta.List:return @span_err(span,format(${message("list","{path}")},path))
    }
}
${notes(0,"macro_rules","!","throw_invalid_attr")}${arms("throw_invalid_attr")}export {@throw_invalid_attr}
${notes(0)}`;
}

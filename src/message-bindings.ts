import {signature} from "./lint-handler";
import {diagnosticError} from "./message-validation";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import type {Directives} from "./use";

export function messageBindings(ctx:RecordIndex,d:Directives){
  const s=ctx.scope;
  const imports=["std::collections::HashSet","fluent_bundle::FluentResource","fluent_syntax::ast::Expression","fluent_syntax::ast::InlineExpression",
    "fluent_syntax::ast::Pattern","fluent_syntax::ast::PatternElement","indexmap::IndexMap","proc_macro2::Span","proc_macro2::TokenStream","quote::quote",
    "syn::ext::IdentExt","crate::diagnostics::error::span_err","crate::diagnostics::utils::FieldMap"];
  need(imports.length===d.uses.length&&!d.modules.length,"message imports");
  for(const [i,u] of d.uses.entries()){
    need(!u.vis&&!u.glob&&!u.extern&&u.path.join("::")===imports[i]&&u.local===u.path.at(-1),"unexpected message binding");
  }
  function checked(path:string,kind:string,owner:string,version?:string){
    const names=path.split("::"),x=s.find(names);
    need(x?.kind===kind&&x.name===names.at(-1)&&x.owner.id===owner&&(!version||x.owner.registry?.startsWith(version)),
      "message syntax source "+path);
    return x.owner;
  }
  need(s.find(["HashSet"])?.external==="std::collections::hash::set::HashSet"&&s.primitive("str")&&s.primitive("bool")&&
    ["String","Vec","Some","None","vec","panic","assert_eq","format"].every(name=>s.prelude(name)),"message prelude");
  checked("FluentResource","struct","fluent_bundle::resource","fluent-bundle-0.16.0");
  for(const name of ["Expression","InlineExpression","PatternElement","fluent_syntax::ast::Entry","Pattern","fluent_syntax::ast::Message"])
    checked(name,name==="Pattern"||name.endsWith("::Message")?"struct":"enum","fluent_syntax::ast","fluent-syntax-0.12.0");
  const map=checked("IndexMap","struct","indexmap::map","indexmap-2.");
  for(const name of ["Span","TokenStream","proc_macro2::Ident"])checked(name,"struct","proc_macro2","proc-macro2-1.");
  checked("quote","macro","quote","quote-1.");
  checked("IdentExt","trait","syn::ext","syn-3.");
  const ident=checked("syn::Ident","fn","syn::ident","syn-3.");
  need(ident.packageTokens?.().join(" ").includes("pub use proc_macro2 :: Ident ;"),"syntax identifier type");
  const utils=checked("FieldMap","type",s.parent?.()?.id+"::utils");
  signature(utils,"pub(super)type FieldMap=IndexMap<String,(syn::Ident,TokenStream)>;");
  need(utils.find(["IndexMap"])?.owner.id===map.id&&utils.find(["TokenStream"])?.owner.id==="proc_macro2","message field map");
  return diagnosticError(ctx,s);
}

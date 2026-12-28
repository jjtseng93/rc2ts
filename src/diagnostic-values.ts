// Validate the derive expansion that creates a Diag and consumes each
// used named field, plus the external conversions needed for its payload.
import {diagnosticState} from "./diagnostic-state";
import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

const q=JSON.stringify;
export function diagnosticValues(ctx:RecordIndex){
  const s=ctx.scope;
  const owner=definition(s,"Diagnostic","trait","rustc_errors::diagnostic");
  definition(s,"Diag","struct",owner.id);
  signature(owner,"pub trait Diagnostic<'a>{#[must_use] #[track_caller] fn into_diag(self,dcx:DiagCtxtHandle<'a>,level:Level)->Diag<'a>;}");
  const fmt=definition(s,"format_diag_message","fn","rustc_errors::formatting");
  need(ctx.load(fmt)?.includes("export function format_diag_message("),"translated diagnostic formatter");
  const msg=s.macro(["msg"]);
  need(msg?.name==="msg"&&msg.owner.id==="rustc_macros","inline message macro");
  const group=msg.owner.child("diagnostics"),builder=group?.child("diagnostic_builder");
  signature(msg.owner,"#[proc_macro] pub fn msg(input:TokenStream)->TokenStream{diagnostics::msg_macro(input)}");
  signature(group?.child("message"),"quote!{rustc_errors::DiagMessage::Inline(std::borrow::Cow::Borrowed(#message))}");
  signature(group,"fn diagnostic_derive(s:Structure<'_>)->TokenStream{DiagnosticDerive::new(s).into_tokens()}");
  const derive=group?.child("diagnostic");
  signature(derive,"let mut diag=rustc_errors::Diag::new(dcx,level,#message);");
  signature(derive,"quote!{#init #formatting_init #preamble #body diag}");
  signature(derive,"#[track_caller] fn into_diag(self,dcx:rustc_errors::DiagCtxtHandle<'_sess>,level:rustc_errors::Level)->rustc_errors::Diag<'_sess>{#implementation}");
  signature(builder,"if self.is_used_in_message(binding){body.extend(self.generate_field_code(binding));}");
  signature(builder,"quote!{diag.arg(stringify!(#ident),#field_binding);}");
  const messages=owner.find(["MultiSpan"])?.owner;
  const convert=messages?.child("diagnostic_impls");
  signature(convert,"impl<'a> IntoDiagArg for &'a Path{fn full_string(self)->DiagArgValue{DiagArgValue::Str(Cow::Owned(self.display().to_string()))}}");
  for(const id of ["std::ffi::CString","rustc_data_structures::small_c_str::SmallCStr"]){
    signature(convert,"impl IntoDiagArg for "+id+"{fn full_string(self)->DiagArgValue{DiagArgValue::Str(Cow::Owned(self.to_string_lossy().into_owned()))}}");
  }
  signature(convert,"into_diag_arg_using_display!(std::io::Error,");
  const small=definition(s,"SmallCStr","struct","rustc_data_structures::small_c_str");
  need(ctx.load(small)?.includes("as_c_str(): ffi.CStr"),"translated C string conversion");
  for(const [id,from] of [["CString","alloc::ffi::c_str"],["Path","std::path"],["c_uint","core::ffi::primitives"],
    ["std::ffi::c_uint","core::ffi::primitives"],["std::io::Error","core::io::error"]]){
    const bits=id.split("::"),b=s.find(bits);
    need(b?.owner.id===from&&b.name===bits.at(-1),"standard library "+id);
  }
  need(s.prelude("String")&&s.primitive("str"),"primitive string inputs");
  const {provider,origin}=diagnosticState(ctx);
  const span=ctx.typeImport(s,["rustc_span","Span"],true);
  const spec=ctx.link(fmt);
  ctx.provide(s,"imports",`export type { c_uint, str } from "@rc2ts/compat";
export { type Location as Loc } from "@rc2ts/host";
export { SmallCStr } from ${q(ctx.link(small))};
export { Diag } from ${q(provider)};
export type { DiagCtxtHandle, Level } from ${q(origin)};
import type { Diag } from ${q(provider)};
import type { DiagCtxtHandle, Level } from ${q(origin)};
export interface Diagnostic {
    into_diag<D>(dcx: DiagCtxtHandle<D>, level: Level, at: import("@rc2ts/host").Location): Diag<D>;
}
export { format_diag_message } from ${q(spec)};
export type { Span } from ${q(span)};
export function msg(inline: string) { return { inline }; }
export type CString = import("@rc2ts/c").ffi.CString;
export namespace std {
    export namespace ffi { export type c_uint = import("@rc2ts/compat").c_uint; }
    export namespace io { export type Error = import("@rc2ts/host").MessageError; }
}
export type Path<L> = import("@rc2ts/host").BytePath & { readonly region?: L };
type Borrowed<T, L> = T extends { readonly v0: infer F }
    ? T & { readonly v0: { [K in keyof F]: F[K] extends Path<unknown> ? Path<L> : F[K] } }
    : T;
export type Variant<E, L> = Borrowed<import("@rc2ts/compat").Variant<E>, L>;
`);
}

// ABI for checked Diagnostic and Subdiagnostic expansions. Reuse the
// existing owned diagnostic, its formatter and translated lint providers.
import {diagnosticState} from "./diagnostic-state";
import type {DiagnosticSchema} from "./diagnostic-schema";
import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import {recordDeclarations,type RecordIndex,type RecordScope} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

const q=JSON.stringify;
function macros(model:DiagnosticSchema,owner:RecordScope){
  const scope=model.scope,ders=new Set([...model.records.values()].map(b=>b.derive));
  const group=scope.derive?.("Diagnostic","diag")?.child("diagnostics");
  need(group?.id==="rustc_macros::diagnostics"&&ders.has("Diagnostic"),"diagnostic derive role");
  signature(owner,"pub trait Diagnostic<'a>{#[must_use] #[track_caller] fn into_diag(self,dcx:DiagCtxtHandle<'a>,level:Level)->Diag<'a>;}");
  signature(owner,"pub trait Subdiagnostic{fn add_to_diag(self,diag:&mut Diag<'_>);}");
  signature(owner,"pub fn span_help(&mut self,sp:impl Into<MultiSpan>,msg:impl Into<DiagMessage>,)->&mut Self{self.sub(Sublevel::Help,msg,sp.into());self}");
  signature(owner,"pub fn subdiagnostic(&mut self,subdiagnostic:impl Subdiagnostic)->&mut Self{subdiagnostic.add_to_diag(self);self}");
  signature(group,"fn diagnostic_derive(s:Structure<'_>)->TokenStream{DiagnosticDerive::new(s).into_tokens()}");
  signature(group.child("message"),"quote!{rustc_errors::DiagMessage::Inline(std::borrow::Cow::Borrowed(#message))}");
  const derive=group.child("diagnostic"),builder=group.child("diagnostic_builder");
  signature(derive,"let mut diag=rustc_errors::Diag::new(dcx,level,#message);");
  signature(derive,"quote!{#init #formatting_init #preamble #body diag}");
  signature(derive,"#[track_caller] fn into_diag(self,dcx:rustc_errors::DiagCtxtHandle<'_sess>,level:rustc_errors::Level)->rustc_errors::Diag<'_sess>{#implementation}");
  signature(builder,"if self.is_used_in_message(binding){body.extend(self.generate_field_code(binding));}");
  signature(builder,"body.extend(second_part);body");
  signature(builder,"quote!{diag.arg(stringify!(#ident),#field_binding);}");
  for(const name of ["span","span_context","subdiagnostic"])signature(builder,"quote!{diag."+name+"(#binding);}");
  for(const [key,style] of Object.entries({Normal:"ShowCode",Short:"HideCodeInline",Hidden:"HideCodeAlways",
      Verbose:"ShowAlways",ToolOnly:"CompletelyHidden"}))
    signature(group.child("utils"),"SuggestionKind::"+key+"=>{quote!{rustc_errors::SuggestionStyle::"+style+"}}");
  if(ders.has("Subdiagnostic")){
    need(scope.derive?.("Subdiagnostic","note")?.child("diagnostics")===group,"subdiagnostic derive role");
    signature(group,"fn subdiagnostic_derive(s:Structure<'_>)->TokenStream{SubdiagnosticDerive::new().into_tokens(s)}");
    const sub=group.child("subdiagnostic");
    signature(sub,"fn add_to_diag(self,#diag:&mut rustc_errors::Diag<'_>){#implementation}");
    signature(sub,"sub_args.insert(stringify!(#ident).into(),rustc_errors::IntoDiagArg::into_diag_arg(#field_binding,&mut #diag.long_ty_path));");
    signature(sub,"let #message=rustc_errors::format_diag_message(&#message_stream,&sub_args);");
    signature(sub,"#init #formatting_init #attr_args #plain_args #calls");
  }
}
function symbolList(ctx:RecordIndex,messages:RecordScope){
  const owner=definition(ctx.scope,"DiagSymbolList","struct","rustc_errors::diagnostic_impls");
  signature(owner,'impl<S:std::fmt::Display> IntoDiagArg for DiagSymbolList<S>{fn full_string(self)->DiagArgValue{DiagArgValue::StrListSepByAnd(self.0.into_iter().map(|sym|Cow::Owned(format!("`{sym}`"))).collect(),)}}');
  need(ctx.recordExport?.(owner,"DiagSymbolList","export class DiagSymbolList<S = Symbol> {")&&
    ctx.recordExport?.(owner,"IntoDiagArg_for_DiagSymbolList","export class IntoDiagArg_for_DiagSymbolList {"),
    "missing translated symbol list");
  signature(messages,"DiagArgValue::StrListSepByAnd(l)=>fluent_value_from_str_list_sep_by_and(l),");
  const rs=`pub fn fluent_value_from_str_list_sep_by_and(l: Vec<Cow<'_, str>>) -> FluentValue<'_> {
    FluentValue::String(match l.as_slice() {
        [] => String::new().into(),
        [single] => single.clone(),
        [first, second] => format!("{first} and {second}").into(),
        [multiple @ .., last] => {
            let mut s = String::new();
            for i in multiple {
                s.push_str(i);
                s.push_str(", ");
            }
            s.push_str("and ");
            s.push_str(last);
            s.into()
        }
    })
}`;
  signature(messages,rs);
  // The Vec is a fresh, consumed result of IntoDiagArg::full_string.
  const fn=`function fluent_value_from_str_list_sep_by_and(l: Vec<Cow<str>>): FluentValue {
    if (!l.length) return String.new().to_string();
    const [single] = l;
    if (l.length === 1) return single;
    if (l.length === 2) {
        let [first, second] = l;
        return \`\${first} and \${second}\`;
    }
    let multiple = l, last = l.pop()!;
    let s = String.new();
    for (let i of multiple) {
        s.push_str(i);
        s.push_str(", ");
    }
    s.push_str("and ");
    s.push_str(last);
    return s.to_string();
}`;
  checkSimilarity(messages.id+"::fluent_value_from_str_list_sep_by_and",rs,fn);
  return [
    'import { DiagSymbolList, IntoDiagArg_for_DiagSymbolList } from '+q(ctx.link(owner))+';',
    'export { DiagSymbolList };',
    'import type { Vec, Cow, str } from "@rc2ts/compat";',
    'import { SynText as String } from "@rc2ts/host";',
    'type FluentValue = string;',
    fn,
    'export function symbol_list(self: DiagSymbolList<string>) {',
    '    const value = IntoDiagArg_for_DiagSymbolList.full_string(self);',
    '    if (value.tag !== "StrListSepByAnd") throw TypeError("invalid DiagSymbolList argument");',
    '    return fluent_value_from_str_list_sep_by_and(value.data);',
    '}',
  ];
}
function checkedTypes(ctx:RecordIndex,used:Set<string>,messages:RecordScope,state:string,provider:string){
  const scope=ctx.scope,convert=messages.child("diagnostic_impls"),result:string[]=[];
  const ref=(path:string)=>"import("+q(ctx.typeImport(scope,path.split("::"),true))+")."+path.split("::").at(-1);
  signature(convert,"impl IntoDiagArg for String{fn full_string(self)->DiagArgValue{DiagArgValue::Str(Cow::Owned(self))}}");
  signature(convert,"impl<'a> IntoDiagArg for &'a str{fn full_string(self)->DiagArgValue{self.to_string().full_string()}}");
  if(used.has("Span")){
    const origin=definition(scope,"Span","struct","rustc_span::span_encoding");
    for(const bound of ["hi","lo"])signature(origin.parent?.(),"pub fn shrink_to_"+bound+"(self)->Span");
    result.push('import type { MultipartSpan } from '+q(state)+';',
      "export type Span = MultipartSpan & { shrink_to_lo(): Span; shrink_to_hi(): Span };");
  }
  if(used.has("bool"))
    signature(convert,'impl IntoDiagArg for bool{fn full_string(self)->DiagArgValue{if self{DiagArgValue::Str(Cow::Borrowed("true"))}else{DiagArgValue::Str(Cow::Borrowed("false"))}}}');
  if(used.has("u64")){
    signature(convert,"into_diag_arg_for_number!(i8,u8,i16,u16,i32,u32,i64,u64,i128,u128,isize,usize);");
    signature(convert,'if let Ok(n)=TryInto::<i32>::try_into(self){$crate::DiagArgValue::Number(n)}else{self.to_string().full_string()}');
  }
  if(used.has("Symbol")){
    const origin=definition(scope,"Symbol","struct","rustc_span::symbol");
    signature(origin,"pub fn to_ident_string(self)->String");
    signature(convert,"impl IntoDiagArg for rustc_span::Symbol{fn full_string(self)->DiagArgValue{self.to_ident_string().full_string()}}");
    result.push("export type Symbol = "+ref("rustc_span::Symbol")+" & { to_ident_string(): string; to_string(): string };");
  }
  if(used.has("Ident")||used.has("std"))signature(convert,"into_diag_arg_using_display!(std::io::Error,Box<dyn std::error::Error>,std::num::NonZero<u32>,Edition,rustc_span::Ident,");
  if(used.has("Ident")){
    definition(scope,"Ident","struct","rustc_span::symbol");
    result.push("export type Ident = "+ref("rustc_span::Ident")+" & { to_string(): string };");
  }
  if(used.has("std")){
    const b=scope.find(["std","io","Error"]);
    need(b?.name==="Error"&&b.kind==="struct"&&b.owner.id==="core::io::error","unverified std::io::Error");
    result.push('export namespace std { export namespace io { export type Error = import("@rc2ts/host").MessageError; } }');
  }
  if(used.has("Ty")){
    const ty=definition(scope,"Ty","struct","rustc_middle::ty");
    signature(ty.child("diagnostics"),"impl IntoDiagArg for Ty<'_>{fn into_diag_arg(self,path:&mut Option<std::path::PathBuf>)->rustc_errors::DiagArgValue{ty::tls::with(|tcx|{let ty=tcx.short_string(tcx.lift(self),path);DiagArgValue::Str(std::borrow::Cow::Owned(ty))})}");
    result.push("export type Ty<L> = "+ref("rustc_middle::ty::Ty")+"<L> & { into_diag_arg(path: Pick<import("+q(provider)+").DiagInner, \"long_ty_path\">): string };");
  }
  if(used.has("DefId")){
    definition(scope,"DefId","struct","rustc_span::def_id");
    result.push("export type DefId = "+ref("rustc_span::def_id::DefId")+";");
  }
  if(used.has("TyCtxt")){
    need(used.has("DefId"),"missing DefId input");
    const context=definition(scope,"TyCtxt","struct","rustc_middle::ty::context");
    signature(context.parent?.()?.child("print")?.child("pretty"),"pub fn def_path_str(self,def_id:impl IntoQueryKey<DefId>)->String");
    result.push("export type TyCtxt<L> = "+ref("rustc_middle::ty::TyCtxt")+"<L> & { def_path_str(id: DefId): string };");
  }
  if(used.has("AssertKind")){
    const syntax=definition(scope,"AssertKind","enum","rustc_middle::mir::syntax");
    signature(syntax.parent?.()?.child("terminator"),"impl<O:fmt::Debug>fmt::Display for AssertKind<O>{fn fmt(&self,f:&mut Formatter<'_>)->fmt::Result");
    const debug=scope.find(["std","fmt","Debug"]);
    need(debug?.name==="Debug"&&debug.kind==="trait"&&debug.owner.id==="core::fmt","unverified Debug");
    const library=debug.owner.libraryTokens?.(),header=library&&recordDeclarations(library).items.get(debug.name);
    need(header?.vis==="pub"&&header.row[header.start]==="trait"&&
      header.row.join(" ").includes("fn fmt ( & self , f : & mut Formatter < ' _ > ) -> Result ;"),"unverified Debug::fmt");
    result.push('import type { fmt } from "@rc2ts/compat";',
      'export interface Debug { fmt(f: fmt.Formatter): fmt.Result; }',
      "export type AssertKind<O> = "+ref("rustc_middle::mir::AssertKind")+"<O> & { to_string(): string };");
  }
  if(used.has("DiagSymbolList"))result.push(...symbolList(ctx,messages));
  return result;
}
export function diagnosticInputs(ctx:RecordIndex,model:DiagnosticSchema,lints:ReadonlySet<string>,sub:boolean){
  const s=ctx.scope,owner=definition(s,"rustc_errors::Diag","struct","rustc_errors::diagnostic");
  macros(model,owner);
  const messages=owner.find(["MultiSpan"])?.owner;
  need(messages?.id==="rustc_error_messages","invalid argument conversions");
  const {origin,provider}=diagnosticState({...ctx,scope:owner}),state=ctx.relative(owner,"state_api");
  const api=[
    'export type { Vec, Option, Tagged, str, u64, bool } from "@rc2ts/compat";',
    'export { IntoDiagArg, type Location as Loc } from "@rc2ts/host";',
    'export { Diag } from '+q(provider)+';',
    'export type { DiagCtxtHandle, Level, ErrCode } from '+q(origin)+';',
    'export { Sublevel, MultiSpan, type MultipartSpan, type Applicability } from '+q(state)+';',
    'export function msg(inline: string) { return { inline }; }',
    ...checkedTypes(ctx,model.used,messages,state,provider)
  ];
  if(sub){
    const fmt=definition(s,"rustc_errors::format_diag_message","fn","rustc_errors::formatting");
    // The formatter contains a template literal, so inspect its actual
    // runtime exports as well as the checked provider signature.
    const code=ctx.load(fmt);
    need(code?.includes("\nexport function format_diag_message(message: DiagMessage, args: DiagArgMap): Cow<str> {")&&
      new Bun.Transpiler({loader:"ts"}).scan(code).exports.includes("format_diag_message"),"translated diagnostic formatter");
    api.push("export { format_diag_message } from "+q(ctx.link(fmt))+";");
  }
  if(lints.size){
    definition(s,"Lint","struct","rustc_lint_defs");
    for(const name of lints){
      const builtin=definition(s,name,"static","rustc_lint_defs::builtin");
      need(ctx.recordExport?.(builtin,name,"export const "+name+" = new Lint("+q(name)+","),"translated builtin lint "+name);
      const spec=q(ctx.link(builtin));
      api.push("export { "+name+" } from "+spec+";");
      if(name===lints.values().next().value)api.push("export type Lint = typeof import("+spec+")."+name+";");
    }
  }
  ctx.provide(s,"api",api.join("\n")+"\n");
}

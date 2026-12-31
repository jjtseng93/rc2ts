// Resolve external calls only when the checked source actually uses them.
// The diagnostic context owns the mutable sink and emission guarantee.
import {read} from "./choice-head";
import {DiagnosticBindings} from "./diagnostic-body-types";
import {checkedCode} from "./diagnostic-derive";
import {definition} from "./expansion-bridge";
import {featureIssues,featureSymbol} from "./feature-issues";
import {binding} from "./flow-bindings";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {entries} from "./query-contract";
import {indent,stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

const q=JSON.stringify;
function warningLint(ctx:RecordIndex,id:string){
  const s=ctx.scope,owner=definition(s,id,"static","rustc_lint_defs::builtin");
  signature(owner.parent?.(),"pub fn name_lower(&self)->String{self.name.to_ascii_lowercase()}");
  const t=owner.source().tokens,i=t.findIndex((v,j)=>v===id&&t[j-1]==="pub");
  need(i>0&&/^[A-Z][A-Z_0-9]*$/.test(id),"invalid lint declaration");
  const k=t.indexOf("}",i),a=read(t.slice(i,k),
    "@name,Warn,@@description,@@marker future_incompatible=future_release_error(@@issue,ReportInDeps::@report),");
  const desc=stringToken(a.description[0]);
  need(a.marker[0]==="@"&&desc!==undefined&&/^\d+$/.test(a.issue[0])&&
    ctx.recordExport?.(owner,id,"export const "+id+" = new Lint("+q(id)+", Level.Warn, "+q(desc)+
      ", { future_incompatible: Some($freeze(future_release_error("+a.issue[0]+", ReportInDeps."+a.report[0]+"))"),
    "unverified future incompatibility lint");
  return ctx.link(owner);
}

function contracts(space:DiagnosticBindings){
  const s=space.ctx.scope,has=(id:string)=>space.calls.has(id);
  if(space.resolved.has("Session")){
    const session=definition(s,"Session","struct","rustc_session::session");
    signature(session,"pub unstable_features:UnstableFeatures");
    signature(session,"pub opts:config::Options");
    const options=session.parent?.()?.child("options");
    signature(session.parent?.()?.child("config"),"pub use crate::options::*;");
    signature(options,"unstable_opts:UnstableOptions [SUBSTRUCT]");
    signature(options,"ui_testing:bool=(false,parse_bool,[UNTRACKED],");
    if(has("UnstableFeatures.is_nightly_build"))
      signature(session.find(["UnstableFeatures"])?.owner,"pub fn is_nightly_build(&self)->bool");
  }
  if(has("MultiSpan.primary_span"))
    signature(definition(s,"MultiSpan","struct","rustc_error_messages"),
      "pub fn primary_span(&self)->Option<Span>{self.primary_spans.first().cloned()}");
  if(space.resolved.has("DiagCtxtHandle")){
    const handle=definition(s,"DiagCtxtHandle","struct","rustc_errors");
    if(has("SessionContext.steal_non_err"))
      signature(handle,"pub fn steal_non_err(self,span:Span,key:StashKey)->Option<Diag<'a>>");
    if(has("SessionContext.struct_span_warn"))
      signature(handle,"#[track_caller] pub fn struct_span_warn(self,span:impl Into<MultiSpan>,msg:impl Into<DiagMessage>,)->Diag<'a>");
    if(has("SessionContext.create_err")||has("ParseSessContext.create_err"))
      signature(handle,"#[track_caller] pub fn create_err(self,err:impl Diagnostic<'a>)->Diag<'a>{err.into_diag(self,Error)}");
  }
  if(space.resolved.has("Diag")){
    const diag=definition(s,"Diag","struct","rustc_errors::diagnostic");
    const methods=new Map([
      ["Diag::new","#[track_caller] pub fn new(dcx:DiagCtxtHandle<'a>,level:Level,message:impl Into<DiagMessage>)->Self"],
      ["Diag.cancel","pub fn cancel(mut self)"],
      ["Diag.with_span","with_fn!{with_span,pub fn span(&mut self,sp:impl Into<MultiSpan>)->&mut Self"],
      ["Diag.with_code","with_fn!{with_code,pub fn code(&mut self,code:ErrCode)->&mut Self"],
      ["Diag.subdiagnostic","pub fn subdiagnostic(&mut self,subdiagnostic:impl Subdiagnostic)->&mut Self"],
      ["Diag.note","with_fn!{with_note,pub fn note(&mut self,msg:impl Into<DiagMessage>)->&mut Self"],
      ["Diag.warn","pub fn warn(&mut self,msg:impl Into<DiagMessage>)->&mut Self{self.sub(Sublevel::Warning,msg,MultiSpan::new());self}"],
      ["Diag.is_lint","pub fn is_lint(&mut self,name:String,has_future_breakage:bool,rust_version:Option<RustcVersion>,)->&mut Self"],
      ["Diag.stash","pub fn stash(mut self,span:Span,key:StashKey)->Option<ErrorGuaranteed>"],
      ["Diag.emit_err","#[track_caller] pub fn emit_err(mut self)->ErrorGuaranteed"]
    ]);
    for(const [id,method] of methods)if(has(id))signature(diag,method);
  }
}

function sessionTypes(space:DiagnosticBindings,lines:Row){
  const api=space.ctx.relative(space.ctx.scope,"api"),roles=space.resolved;
  const names=new Set(["Diag","DiagCtxtHandle","Loc","Level","ErrCode"]);
  if(roles.has("Span"))names.add("Span");
  if(roles.has("Symbol"))names.add("Symbol as Name");
  lines.push("import type { "+[...names].join(", ")+" } from "+q(api)+";",
    'import type { Option, str, u32 } from "@rc2ts/compat";');
  if(roles.has("Symbol"))lines.push("export type Symbol=Name & { as_str():str };");
  if(roles.has("DiagMessage"))lines.push('export type { DiagMessage } from "@rc2ts/host";');
  if(space.sessionImports.has("Into"))lines.push("export interface Into<T>{into():T}");
  if(space.calls.has("MultiSpan.primary_span")){
    space.model.primaryList=true;
    need(roles.has("Span"),"span list needs a verified Span");
    lines.push("import { MultiSpan, primary_spans } from "+q(api)+";",
      "export class SpanList implements Into<MultiSpan> {",
      "    constructor(private readonly spans: Span[]) {}",
      "    into(){return primary_spans(this.spans);}","}");
  }
  const literal=space.itemsByName.get("LitError");
  if(literal){
    const variants=literal.cases.map(v=>v.name);
    need(roles.has("Symbol")&&new Set(variants).size===variants.length&&variants.length,"invalid literal cases");
    for(const v of literal.cases){
      const fields=v.fields.map(f=>"readonly "+space.slots.get(f)+": "+(f.type.row[0]==="&"?"str":f.type.row[0]));
      // The matching code uses instanceof. A structural object with the
      // same tag must not satisfy the public input contract.
      lines.push("export class "+v.name+" { declare private readonly $variant: void; readonly tag = "+
        q(v.name)+"; constructor("+fields.join(", ")+") {} }");
    }
    lines.push("export type LitError = "+variants.join(" | ")+";",
      "export const LitError = { "+variants.join(", ")+" };");
  }
  if(!roles.has("Session")&&!roles.has("ParseSess"))return;
  lines.push(`declare const guarantee: unique symbol;
export type ErrorGuaranteed={readonly [guarantee]:"rustc_span::ErrorGuaranteed"};
export type EmittingDiag<$a>=Diag<$a>&{emit_err(at:Loc):ErrorGuaranteed};
export interface ParseContext<$a>{
    readonly handle:DiagCtxtHandle<$a>;
    readonly Error:Level;
    attach(diag:Diag<$a>):EmittingDiag<$a>;
}`);
  if(roles.has("ParseSess"))lines.push("export interface ParseSess<$a>{ dcx():ParseContext<$a> }");
  if(roles.has("Session")){
    const methods:Row=[];
    if(space.keys.size){
      need(roles.has("Span"),"stash key requires a resolved Span");
      lines.push("import type { Span as Site } from "+q(space.ctx.typeImport(space.ctx.scope,["rustc_span","Span"],true))+";",
        "type Key=typeof StashKey[keyof typeof StashKey];");
      if(space.calls.has("SessionContext.steal_non_err"))methods.push("steal_non_err(span:Site,key:Key):Option<Diag<$a>>;");
      if(space.calls.has("SessionContext.struct_span_warn")){
        lines.push(`export type StashedDiag<$a>=Diag<$a>&{
    is_lint(name:string,has_future_breakage:boolean,rust_version:null):StashedDiag<$a>;
    stash(span:Span,key:Key):Option<ErrorGuaranteed>;
};`);
        methods.push("struct_span_warn(span:Span,explain:str,at:Loc):StashedDiag<$a>;");
      }
    }else need(!space.calls.has("SessionContext.struct_span_warn"),"unstashed warnings unsupported");
    lines.push(`export interface Session<$a>{
    opts:{unstable_opts:{ui_testing:boolean}};
    unstable_features:{is_nightly_build():boolean};
    dcx():ParseContext<$a>&{
${indent(indent(methods.join("\n")))}
    };
}`);
  }
}
export function sessionInputs(space:DiagnosticBindings){
  contracts(space);
  const lines:Row=[],{ctx}=space,s=ctx.scope;
  for(const name of ["Span","Symbol"])if(space.resolved.has(name))space.model.used.add(name);
  sessionTypes(space,lines);
  for(const id of space.lints)lines.push("export { "+id+" } from "+q(warningLint(ctx,id))+";");
  if(space.resolved.has("GateIssue")){
    const {path}=featureIssues(ctx,s);
    signature(definition(s,"GateIssue","enum","rustc_feature"),"pub enum GateIssue{Language,Library(Option<NonZero<u32>>),}");
    lines.push("export type GateIssue=import("+q(path)+").GateIssue;",
      'export const GateIssue={Language:"Language"} as const;');
    if(space.sessionImports.has("find_feature_issue"))lines.push("export { find_feature_issue } from "+q(path)+";");
  }
  if(space.keys.size){
    const name=binding(s,"StashKey","enum"),keys=entries(name);
    need(name.owner.id==="rustc_errors"&&[...keys.values()].every(e=>!e.tuple&&!e.fields),"non-unit stash key");
    const selected=[...space.keys].map(key=>{
      need(keys.has(key),"unknown stash key "+key);
      return key+":"+[...keys.keys()].indexOf(key);
    });
    lines.push("export const StashKey={"+selected.join(",")+"} as const;");
  }
  if(space.featureNames.size){
    const names=[...space.featureNames].map(name=>name+":"+q(featureSymbol(s,name)));
    lines.push("export const sym={"+names.join(",")+"} as const;");
  }
  for(const id of space.codes)lines.push("export const "+id+"="+checkedCode(space.model,id)+";");
  for(const env of space.env)lines.push("export const $"+env+"="+q(ctx.env.get(env)??null)+" as Option<str>;");
  if(space.locations.sites.length){
    space.sessionImports.add("at");
    lines.push('import { Location } from "@rc2ts/host";',"export const at = [");
    for(const site of space.locations.sites)lines.push("    "+site+",");
    lines.push("] as const;");
  }
  return [...lines,""].join("\n");
}

// Monomorphized entry points generated from each active derive. No
// dynamic callbacks, no independent handwritten bodies in this module.
export function diagnosticDispatch(space:DiagnosticBindings){
  const create:Row=[],decorate:Row=[],imports:Row=[],lines:Row=[];
  for(const name of space.callbacks){
    if(space.manual.has(name)){
      const item=space.local.get(name);
      need(item?.kind==="struct"&&item.vis,"diagnostic implementation is private");
      create.push(`${name}<$a>(dcx: ParseContext<$a>, self: inputs.${name}, at: Loc) {
    return dcx.attach(self.into_diag(dcx.handle, dcx.Error, at));
},`);
      continue;
    }
    const b=space.model.records.get(name);
    need(b?.derive&&b.kind==="struct"&&!b.params.length,"unsupported dispatch target "+name);
    if(b.derive==="Diagnostic")create.push(`${name}<$a>(dcx: ParseContext<$a>, self: Parameters<typeof ${name}_into_diag>[0], at: Loc) {
    return dcx.attach(${name}_into_diag(self, dcx.handle, dcx.Error, at));
},`);
    else decorate.push(`${name}<$a>(diag: Diag<$a>, self: Parameters<typeof ${name}_add_to_diag>[0]) {
    ${name}_add_to_diag(self, diag);
    return diag;
},`);
  }
  if(create.length){
    imports.push("create_err");
    lines.push("import type { ParseContext } from "+q(space.ctx.relative(space.ctx.scope,"session"))+";",
      "export const create_err = {",indent(create.join("\n")),"};");
  }
  if(decorate.length){
    imports.push("subdiagnostic");
    lines.push("export const subdiagnostic = {",indent(decorate.join("\n")),"};");
  }
  return {imports,lines};
}

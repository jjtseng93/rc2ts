// Call-site projection for the Span input of feature_err. The session provides
// the actual diagnostic sink. Its values include cancellation and note ordering.
import {read} from "./choice-head";
import {diagnosticState} from "./diagnostic-state";
import {definition} from "./expansion-bridge";
import {featureIssues,featureSymbol} from "./feature-issues";
import {binding} from "./flow-bindings";
import {signature} from "./lint-handler";
import {entries} from "./query-contract";
import {stringToken} from "./record-code";
import type {RecordIndex,RecordScope} from "./record-index";
import {checkSimilarity} from "./similarity";
import {readDirective,type Directives} from "./use";
import {localModule} from "./scalar-cursor";
import {need} from "./traversal-model";

const q=JSON.stringify;
function gateImports(d:RecordScope){
  const used=new Map([
    ["std::num",["NonZero"]], ["rustc_errors::codes",["*"]],
    ["rustc_errors",["Diag","DiagCtxtHandle","DiagMessage","Diagnostic","Level","MultiSpan","StashKey"]],
    ["rustc_feature",["GateIssue","find_feature_issue"]], ["rustc_macros",["Subdiagnostic"]],
    ["rustc_span",["Span","Symbol","sym"]], ["crate",["Session"]]
  ]);
  const names:string[]=[];
  for(const row of d.source().uses){
    const parsed:Directives={uses:[],modules:[]};
    if(readDirective(row,0,parsed)!==row.length)continue;
    const glob=parsed.uses[0];
    if(glob?.glob&&parsed.uses.length===1&&used.delete(glob.path.join("::"))){names.push(row.join(" "));continue;}
    const owner=parsed.uses[0]?.path.slice(0,-1).join("::"),group=used.get(owner);
    if(!group)continue;
    const selected=parsed.uses.filter(b=>group.includes(b.local)&&b.path.join("::")===owner+"::"+b.local).map(b=>b.local);
    if(!selected.length)continue;
    need(selected.length===group.length,"incomplete imports from "+owner);
    used.delete(owner);
    names.push("use "+owner+"::"+(selected.length===1?selected[0]:"{"+selected.join(",")+"}")+";");
  }
  need(!used.size,"unresolved feature imports "+[...used.keys()].join(","));
  const session=definition(d,"Session","struct","rustc_session::session");
  signature(session,"pub fn dcx(&self)->DiagCtxtHandle<'_>");
  signature(session,"pub unstable_features:UnstableFeatures");
  const feature=definition(d,"GateIssue","enum","rustc_feature");
  signature(feature,"pub fn is_nightly_build(&self)->bool");
  const options=session.parent?.()?.child("options");
  signature(options,"ui_testing:bool=(false,parse_bool,[UNTRACKED],");
  definition(d,"Subdiagnostic","macro","rustc_macros");
  definition(d,"Diagnostic","trait","rustc_errors::diagnostic");
  definition(d,"DiagMessage","enum","rustc_error_messages");
  definition(d,"Symbol","struct","rustc_span::symbol");
  definition(d,"Span","struct","rustc_span::span_encoding");
  need(d.find(["NonZero"])?.owner.id==="core::num::nonzero","issue number type");
  const handle=definition(d,"DiagCtxtHandle","struct","rustc_errors");
  signature(handle,"pub fn steal_non_err(self,span:Span,key:StashKey)->Option<Diag<'a>>");
  signature(handle,"#[track_caller] pub fn create_err(self,err:impl Diagnostic<'a>)->Diag<'a>{err.into_diag(self,Error)}");
  const diag=definition(d,"Diag","struct","rustc_errors::diagnostic");
  signature(diag,"pub fn emit(mut self)");
  signature(diag,"pub fn cancel(mut self)");
  signature(diag,"pub fn subdiagnostic(&mut self,subdiagnostic:impl Subdiagnostic)->&mut Self");
  signature(diag,"with_fn!{with_note,pub fn note(&mut self,msg:impl Into<DiagMessage>)->&mut Self");
  const multi=definition(d,"MultiSpan","struct","rustc_error_messages");
  signature(multi,"pub fn primary_span(&self)->Option<Span>{self.primary_spans.first().cloned()}");
  const stash=binding(d,"StashKey","enum"),keys=entries(stash);
  const key=[...keys.keys()].indexOf("EarlySyntaxWarning");
  need(stash.owner===handle&&key>=0&&[...keys.values()].every(e=>!e.tuple&&!e.fields),"non-unit stash key");
  return {key,names};
}

export function featureDiagnostic(ctx:RecordIndex){
  const d=definition(ctx.scope,"feature_err","fn","rustc_session::diagnostics"),{key,names}=gateImports(d);
  const issues=featureIssues(ctx,d);
  const {provider,origin,multi}=diagnosticState({...ctx,scope:d});
  const {items,implementations}=d.source();
  const row=(name:string)=>items.get(name)!.row;
  function impl(name:string){
    const found=implementations.filter(x=>x.row.slice(0,x.row.indexOf("{")).includes(name));
    need(found.length===1,"feature impl "+name);
    return found[0].row;
  }
  const codeItems=["feature_err","feature_err_issue","add_feature_diagnostics_for_issue","FeatureGateError"].map(row);
  codeItems.push(impl("FeatureGateError"));
  const captures=read(codeItems.flat(),`#[track_caller] pub fn feature_err(
sess: &Session,
feature: Symbol,
span: impl Into<MultiSpan>,
explain: impl Into<DiagMessage>,
) -> Diag<'_> {
feature_err_issue(sess, feature, span, GateIssue::Language, explain)
}
#[track_caller] pub fn feature_err_issue(
sess: &Session,
feature: Symbol,
span: impl Into<MultiSpan>,
issue: GateIssue,
explain: impl Into<DiagMessage>,
) -> Diag<'_> {
let span = span.into();
if let Some(span) = span.primary_span()
&& let Some(err) = sess.dcx().steal_non_err(span, StashKey::EarlySyntaxWarning)
{
err.cancel()
}
let mut err = sess.dcx().create_err(FeatureGateError { span, explain: explain.into() });
add_feature_diagnostics_for_issue(&mut err, sess, feature, issue, false, None);
err
}
pub fn add_feature_diagnostics_for_issue(
err: &mut Diag<'_>,
sess: &Session,
feature: Symbol,
issue: GateIssue,
feature_from_cli: bool,
inject_span: Option<Span>,
) {
if let Some(n) = find_feature_issue(feature, issue) {
err.subdiagnostic(FeatureDiagnosticForIssue { n });
}
if sess.unstable_features.is_nightly_build() {
if feature_from_cli {
err.subdiagnostic(CliFeatureDiagnosticHelp { feature });
} else if let Some(span) = inject_span {
err.subdiagnostic(FeatureDiagnosticSuggestion { feature, span });
} else {
err.subdiagnostic(FeatureDiagnosticHelp { feature });
}
if feature == sym::rustc_attrs {
} else if sess.opts.unstable_opts.ui_testing {
err.subdiagnostic(SuggestUpgradeCompiler::ui_testing());
} else if let Some(suggestion) = SuggestUpgradeCompiler::new() {
err.subdiagnostic(suggestion);
}
}
}
pub(crate) struct FeatureGateError {
pub(crate) span: MultiSpan,
pub(crate) explain: DiagMessage,
}
impl<'a> Diagnostic<'a> for FeatureGateError {
#[track_caller] fn into_diag(self, dcx: DiagCtxtHandle<'a>, level: Level) -> Diag<'a> {
Diag::new(dcx, level, self.explain).with_span(self.span).with_code(@code)
}
}`);
  const id=captures.code[0],code=d.find([id]);
  need(code?.kind==="const"&&code.name===id&&code.owner.id==="rustc_errors::codes"&&/^E\d{4}$/.test(id),"error code");
  signature(code.owner,'pub const ${concat(E,$num)}:$crate::ErrCode=$crate::ErrCode::from_u32($num);');
  const upgrade=impl("SuggestUpgradeCompiler");
  const data=read(upgrade,`impl SuggestUpgradeCompiler{
    pub(crate) fn ui_testing()->Self{Self{date:@@date}}
    pub(crate) fn new()->Option<Self>{let date=option_env!(@@var)?;Some(Self{date})}
  }`);
  const when=stringToken(data.date[0]),env=stringToken(data.var[0]);
  need(when!==undefined&&env!==undefined,"compiler date literal");
  const derive=["FeatureDiagnosticForIssue","SuggestUpgradeCompiler","FeatureDiagnosticHelp","FeatureDiagnosticSuggestion","CliFeatureDiagnosticHelp"].map(row);
  const labels=read(derive.flat(),`
    #[derive(Subdiagnostic)] #[note(@@issue)] pub(crate) struct FeatureDiagnosticForIssue{pub(crate) n:NonZero<u32>,}
    #[derive(Subdiagnostic)] #[note(@@upgrade)] pub(crate) struct SuggestUpgradeCompiler{date:&'static str,}
    #[derive(Subdiagnostic)] #[help(@@help)] pub(crate) struct FeatureDiagnosticHelp{pub(crate) feature:Symbol,}
    #[derive(Subdiagnostic)] #[suggestion(@@message,applicability="maybe-incorrect",code=@@replacement)]
    pub(crate) struct FeatureDiagnosticSuggestion{pub feature:Symbol,#[primary_span] pub span:Span,}
    #[derive(Subdiagnostic)] #[help(@@cli)] pub(crate) struct CliFeatureDiagnosticHelp{pub(crate) feature:Symbol,}
  `);
  const render=(name:string,field:string)=>{
    const text=stringToken(labels[name][0]),key="{"+(name==="replacement"?"":"$")+field+"}";
    need(text!==undefined&&text.includes(key)&&!/[{}]/.test(text.replaceAll(key,"")),"feature subdiagnostic "+name);
    return text.split(key).map(x=>q(x)).join("+"+field+(field==="n"?".get()":"")+"+");
  };
  const api=`import {type NonZero,type u32,type Symbol,type Option} from "@rc2ts/compat";
import type {Span} from "types/rustc_span";
import type {FeatureGateError} from "${localModule(d,"features")}";
export {type NonZero,type u32,type Symbol,type bool,type Option,None,Some} from "@rc2ts/compat";
export {type Location as Loc,type DiagMessage} from "@rc2ts/host";
export {Diag as Diagnostic} from "${provider}";
export {MultiSpan} from "${multi}";
export type {Span};
export type {Level,DiagCtxtHandle} from "${origin}";
export const ${id}=${Number(id.slice(1))} as import("${origin}").ErrCode;
export const StashKey={EarlySyntaxWarning:${key}} as const;
export const sym={rustc_attrs:${q(featureSymbol(d,"rustc_attrs"))}} as const;
export type GateIssue=import("${issues.path}").GateIssue;
export const GateIssue={Language:"Language"} as const;
export {find_feature_issue} from "${issues.path}";
export function option_env(_name:${q(env)}):Option<string>{return ${q(ctx.env.get(env)??null)};}
export type Note={kind:"note"|"help";message:string}|
    {kind:"suggestion";message:string;span:Span;code:string;applicability:"maybe-incorrect"};
export function FeatureDiagnosticForIssue({n}:{n:NonZero<u32>}):Note{return {kind:"note",message:${render("issue","n")}}}
export function FeatureDiagnosticHelp({feature}:{feature:Symbol}):Note{return {kind:"help",message:${render("help","feature")}}}
export function CliFeatureDiagnosticHelp({feature}:{feature:Symbol}):Note{return {kind:"help",message:${render("cli","feature")}}}
export function FeatureDiagnosticSuggestion({feature,span}:{feature:Symbol;span:Span}):Note{
    return {kind:"suggestion",message:${render("message","feature")},span,code:${render("replacement","feature")},applicability:"maybe-incorrect"};
}
export function Upgrade({date}:{date:string}):Note{return {kind:"note",message:${render("upgrade","date")}}}
export interface Diag {
    subdiagnostic(child:Note):void;
    children:{clear():void};
    note(message:string):void;
    emit():void;
}
export interface Session {
    opts:{unstable_opts:{ui_testing:boolean}};
    unstable_features:{is_nightly_build():boolean};
    dcx():{
        steal_non_err(span:Span,key:typeof StashKey.EarlySyntaxWarning):Option<{cancel():void}>;
        create_err(value:FeatureGateError,at:import("@rc2ts/host").Location):Diag;
    };
}
`;
  ctx.provide(d,"gate",api);
  const source=[...names,...codeItems.flat(),...derive[0],...derive[1],...upgrade,...derive.slice(2).flat()].join(" ");
  const ts=`import {NonZero,u32,Diag,Diagnostic,Loc,DiagMessage,DiagCtxtHandle,Level,MultiSpan,StashKey,GateIssue,find_feature_issue,Span,Symbol,sym,Session,bool,Option,None,Some,FeatureDiagnosticForIssue,FeatureDiagnosticHelp,FeatureDiagnosticSuggestion,CliFeatureDiagnosticHelp,Upgrade,option_env,${id}} from "${localModule(d,"gate")}"
export function feature_err(sess:Session,feature:Symbol,span:Span,explain:DiagMessage,at:Loc):Diag{
    return feature_err_issue(sess,feature,span,GateIssue.Language,explain,at)
}
export function feature_err_issue(sess:Session,feature:Symbol,span:Span,issue:GateIssue,explain:DiagMessage,at:Loc):Diag{
    let multi=MultiSpan.from(span)
    let primary=multi.primary_spans.at(0)??None
    if(primary!==None){
        let err=sess.dcx().steal_non_err(primary,StashKey.EarlySyntaxWarning)
        if(err)err.cancel()
    }
    let err=sess.dcx().create_err(new FeatureGateError(multi,explain),at);
    add_feature_diagnostics_for_issue(err,sess,feature,issue,false,None)
    return err
}
export function add_feature_diagnostics_for_issue(err:Diag,sess:Session,feature:Symbol,issue:GateIssue,feature_from_cli:bool,inject_span:Option<Span>){
    let n=find_feature_issue(feature,issue)
    if(n)err.subdiagnostic(FeatureDiagnosticForIssue({n}));
    if(sess.unstable_features.is_nightly_build()){
        if(feature_from_cli){
            err.subdiagnostic(CliFeatureDiagnosticHelp({feature}))
        }else if(inject_span!==None){
            err.subdiagnostic(FeatureDiagnosticSuggestion({feature,span:inject_span}))
        }else{
            err.subdiagnostic(FeatureDiagnosticHelp({feature}))
        }
        if(feature===sym.rustc_attrs){
        }else if(sess.opts.unstable_opts.ui_testing){
            err.subdiagnostic(SuggestUpgradeCompiler.ui_testing())
        }else{
            let suggestion=SuggestUpgradeCompiler.new()
            if(suggestion)err.subdiagnostic(suggestion)
        }
    }
}
export class FeatureGateError{
    constructor(readonly span:MultiSpan,readonly explain:DiagMessage){}
    into_diag(dcx:DiagCtxtHandle<unknown>,level:Level,at:Loc){
        return Diagnostic.new(dcx,level,this.explain,at).with_span(this.span).with_code(${id})
    }
}
export interface FeatureDiagnosticForIssue{n:NonZero<u32>}
export interface SuggestUpgradeCompiler{date:string}
export const SuggestUpgradeCompiler={
    ui_testing(){return Upgrade({date:${q(when)}})},
    new(){
        let date=option_env(${q(env)})
        return date===None?None:Some(Upgrade({date}))
    }
}
export interface FeatureDiagnosticHelp{feature:Symbol}
export interface FeatureDiagnosticSuggestion{feature:Symbol;span:Span}
export interface CliFeatureDiagnosticHelp{feature:Symbol}
`;
  checkSimilarity(d.id+"::feature_err",source,ts);
  return {source,ts,path:ctx.provide(d,"features",ts),api:ctx.relative(d,"gate"),issues};
}

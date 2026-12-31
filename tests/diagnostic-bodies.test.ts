import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {diagnosticFixture,root} from "./diagnostic-fixture";
import {auditProbe,buildProbe} from "./native-audit";
import {diagnosticBodies} from "../src/diagnostic-bodies";

function edited(src:string){
  const first=src.indexOf("fn looks_like_width_suffix"),second=src.indexOf("fn fix_base_capitalisation");
  const end=src.indexOf("let dcx = psess.dcx();");
  const reordered=src.slice(0,first)+src.slice(second,end)+src.slice(first,second)+src.slice(end);
  return reordered.replaceAll("looks_like_width_suffix","check_for_integer_width")
    .replaceAll("fix_base_capitalisation","correct_base_capitalisation")
    .replaceAll("FeatureGateError","UnsupportedFeature")
    .replace("impl<'a> Diagnostic<'a>","impl<'cx> Diagnostic<'cx>")
    .replace("#[track_caller]\n    fn into_diag(self, dcx: DiagCtxtHandle<'a>, level: Level) -> Diag<'a>",
      "fn into_diag(self, dcx: DiagCtxtHandle<'cx>, level: Level) -> Diag<'cx>")
    .replaceAll("SuggestUpgradeCompiler::new","SuggestUpgradeCompiler::from_environment")
    .replace("fn new() -> Option<Self>","fn from_environment() -> Option<Self>")
    .replace("#[track_caller]\npub fn feature_warn(","#[cfg(any())]\nfn removed() { unresolved() }\npub fn report_warning(")
    .replaceAll("feature_warn_issue","report_warning_issue")
    .replace("err.warn(lint.desc);\n    err.note(", "err.warn(lint.desc).note(")
    .replace("'O' => 8","'O' => 10").replace("s.len() > 1","s.len() > 2");
}
for(const changed of [false,true])test(changed?
    "changed algorithms, caller tracking and declaration order follow the new Rust":
    "session gates and literal diagnoses execute the actual derived bodies",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-session-diagnostic-"));
  try{
    const fixture=await diagnosticFixture(dir);
    for(const arch of ["arm64","x64"]){
      const hasDate=arch==="arm64",env=new Map<string,string>();
      if(hasDate)env.set("CFG_VER_DATE","2025-04-15");
      const {index,resolver,providers,configure}=await fixture(arch,env);
      const file=join(root,"rustc_session/src/diagnostics.rs"),original=readFileSync(file,"utf8");
      const src=changed?edited(original):original;
      const target=index.target(file),base=target.slice(0,-3),r=resolver(file),ts=translate(src,target,r);
      expect(similarity(src,ts)).toBeGreaterThanOrEqual(.60);
      expect(ts).not.toContain("export interface InvalidLiteralSuffix");
      expect(ts).toContain("interface InvalidLiteralSuffix");
      const rsLit=src.slice(src.indexOf("pub fn report_lit_error"),src.indexOf("#[derive(Diagnostic)]",src.indexOf("pub fn report_lit_error")));
      const tsLit=ts.slice(ts.indexOf("export function report_lit_error"),ts.indexOf("// #[derive(Diagnostic)]",ts.indexOf("export function report_lit_error")));
      expect(similarity(rsLit,tsLit)).toBeGreaterThanOrEqual(.60);
      if(changed){
        expect(ts).toContain("function check_for_integer_width(");
        expect(ts).toContain("correct_base_capitalisation(symbol.as_str(), suf)");
        expect(ts).toContain("SuggestUpgradeCompiler.from_environment()");
        expect(ts).toContain("into_diag<$cx>(dcx: DiagCtxtHandle<$cx>");
        expect(ts).not.toContain("unresolved");
      }
      await Bun.write(target,ts);providers.set(file,ts);
      const {config,main}=await configure();
      const entries=["",".derive",".api",".session"].map(n=>base+n+".ts");
      const derive=readFileSync(base+".derive.ts","utf8");
      expect(derive.match(/(?:_into_diag|_add_to_diag)</g)?.length).toBe(70);
      const imports=Object.entries({m:"",d:".derive",api:".api",h:".session"}).map(([k,v])=>
        "import * as "+k+" from "+JSON.stringify(base+v)+";");
      function line(marker:string){
        const at=src.indexOf(marker);
        expect(at).toBeGreaterThan(0);
        return src.slice(0,at).split("\n").length;
      }
      const metadata="const literalLine="+line("dcx.create_err(InvalidLiteralSuffix")+", reportLine="+
        line(".emit_err()")+", hasDate="+hasDate+";";
      const warning=changed?'m.report_warning(sess,feature,span,"warning");':'m.feature_warn(sess,feature,span,"warning",at);';
      const location=changed?line("report_warning_issue(sess,") :31;
      await Bun.write(main,[...imports,metadata,"const changed="+changed+", warningLine="+location+";",
        program.replace("/* warn */",warning)].join("\n"));
      const check=Bun.spawnSync([process.execPath,"check","--no-script","--strict","--no-follow-imports",...entries,main],{cwd:dir});
      expect(check.exitCode,check.stdout.toString()+check.stderr.toString()).toBe(0);
      for(const entry of entries){
        const audit=auditProbe(dir,entry,config);
        expect(audit.causes,audit.log).toBe(0);
      }
      const {probe,causes,log}=buildProbe(dir,main,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,"--tsconfig-override="+config,main],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:dir});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("ok\n");
      }
      if(changed)continue;
      const emit=(text:string)=>diagnosticBodies(r.recordIndex!(),text,rustTokens(text,true));
      for(const [before,after] of [
        ["pub(crate) n: NonZero<u32>","pub(crate) n: NonZero<u64>"],
        ["impl<'a> Diagnostic<'a>","impl<'a> Diagnostic<'_>"],
        ["Some(fixed) = fix_base_capitalisation", "Some(fixed) = bad_call"],
        ["dcx.create_err(OctalFloatLiteralNotSupported { span })", "dcx.create_err(InvalidNumLiteralSuffix { span })"],
        ["use crate::Session;", "use crate::Other;"],
        ["pub(crate) path: &'a std::path::Path", "pub(crate) path: &'z std::path::Path"],
        ["err.stash(span, StashKey::EarlySyntaxWarning);","err.stash(feature, StashKey::EarlySyntaxWarning);"],
        ["err.stash(span, StashKey::EarlySyntaxWarning);","err.cancel(); err.stash(span, StashKey::EarlySyntaxWarning);"],
        ["let span = span.into();","let first = span.into(); let span = span.into();"],
        ["let mut err = sess.dcx().struct_span_warn", "let err = sess.dcx().struct_span_warn"],
        ["err.subdiagnostic(FeatureDiagnosticForIssue { n });","err.subdiagnostic(FeatureDiagnosticForIssue { n: feature });"],
        ["::EarlySyntaxWarning","::MissingStashKey"],
        ["E0658","E9999"]
      ]){
        expect(src).toContain(before);
        expect(()=>emit(src.replace(before,after))).toThrow();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

const program=String.raw`
import { Location, BytePath } from "@rc2ts/host";
import { NonZero } from "@rc2ts/compat";
import type { Span as SiteInput } from "types/rustc_span";
const at=Location.caller("driver.rs",31,7);
const handle={} as api.DiagCtxtHandle<"session">,error={} as api.Level,warning={} as api.Level;
const proof={} as h.ErrorGuaranteed;
type VariantInput={readonly tag:"IntTooLarge"; readonly base:number} extends h.LitError?false:true;
const rejectsStructuralVariant:VariantInput=true;
function check(ok:boolean,detail:string){if(!ok)throw Error(detail);}
class Name{
    constructor(readonly text:string){}
    as_str(){return this.text;}
    to_ident_string(){return this.text;}
    to_string(){return this.text;}
}
function symbol(text:string):h.Symbol{return new Name(text) as Name & h.Symbol;}
class Site{
    constructor(readonly start:number,readonly end:number){}
    lo(){return this.start;} hi(){return this.end;} is_empty(){return this.start===this.end;}
    ctxt(){return {outer_expn_data(){return {call_site:range(0,100)};}};}
    in_derive_expansion(){return false;}
    overlaps_or_adjacent(other:api.Span){return this.start<=other.hi()&&other.lo()<=this.end;}
    overlaps(other:api.Span){return this.start<other.hi()&&other.lo()<this.end;}
    shrink_to_lo(){return range(this.start,this.start);}
    shrink_to_hi(){return range(this.end,this.end);}
}
function range(a:number,b:number):api.Span{return new Site(a,b) as Site & api.Span;}
const span=range(5,9),second=range(10,15);
class Active extends api.Diag<"session">{
    constructor(value:api.Diag<"session">,readonly context:Context){
        super(value.dcx,value.diag);
        value.cancel();
    }
    is_lint(name:string,future:boolean,version:null){
        check(!future&&version===null,"future warning arguments");
        this.context.name=name;
        return this;
    }
    stash(site:api.Span,key:typeof h.StashKey.EarlySyntaxWarning){
        check(key===h.StashKey.EarlySyntaxWarning&&this.diag!.level===warning,"stash key");
        this.context.site=site;
        this.context.saved=this;
        return null;
    }
    emit_err(where:Location){
        check(this.diag!.level===error,"emit level");
        this.context.emitted=where;
        this.cancel();
        return proof;
    }
}
class Context{
    site:SiteInput|null=null;
    saved:Active|null=null;
    emitted:Location|null=null;
    name="";
    readonly handle=handle;
    readonly Error=error;
    attach(diag:api.Diag<"session">){
        return new Active(diag,this);
    }
    struct_span_warn(site:api.Span,explain:string,where:Location){
        return new Active(api.Diag.new(handle,warning,explain,where).with_span(api.MultiSpan.from_span(site)),this);
    }
    steal_non_err(site:SiteInput,key:typeof h.StashKey.EarlySyntaxWarning){
        check(key===h.StashKey.EarlySyntaxWarning,"lookup key");
        if(site!==this.site)return null;
        const prior=this.saved;
        this.saved=null;
        return prior;
    }
}
const cx=new Context();
let nightly=false;
const sess:h.Session<"session">={
    opts:{unstable_opts:{ui_testing:false}},
    unstable_features:{is_nightly_build(){return nightly;}},
    dcx(){return cx;}
};
const feature=symbol("generic_const_exprs");
function suggestion(diag:api.Diag<"session">){
    const v=diag.diag!.suggestions;
    if(v.tag!=="Enabled")throw Error("expected suggestions");
    return v.data[0].substitutions[0].parts[0].snippet;
}
function literal(err:h.LitError){return m.create_lit_error(sess,err,span);}
function integer(text:string,prefix="0"){return literal(new h.LitError.InvalidIntSuffix(symbol(prefix),symbol(text)));}
const suffix=literal(new h.LitError.InvalidSuffix("string",symbol("π"))).diag!;
check(suffix.args.get("suffix")==="π"&&suffix.args.get("kind")==="string","invalid suffix");
check(suffix.emitted_at.file==="rustc_session/src/diagnostics.rs"&&suffix.emitted_at.line===literalLine,"untracked source location");
check(integer("u257").diag!.args.get("width")==="257"&&integer("i32").diag!.args.get("width")==="32","integer width");
check(suggestion(integer("XDe_Adu64"))==="0xDe_Adu64"&&suggestion(integer("B10"))==="0b10"&&suggestion(integer("O77i9"))==="0o77i9","base correction");
check(integer("u9").diag!.args.get(changed?"suffix":"width")===(changed?"u9":"9"),"width cutoff");
check(changed?suggestion(integer("O8"))==="0o8":integer("O8").diag!.args.get("suffix")==="O8","changed radix");
for(const text of ["B2","XZ","π","u１","i"]){
    check(integer(text).diag!.args.get("suffix")===text,"rejected correction "+text);
}
check(integer("Xaa","7").diag!.args.get("suffix")==="Xaa","prefix");
check(literal(new h.LitError.InvalidFloatSuffix(symbol("f80"))).diag!.args.get("width")==="80","float width");
check(literal(new h.LitError.InvalidFloatSuffix(symbol("fπ"))).diag!.args.get("suffix")==="fπ","float suffix");
for(const base of [2,8,16])check(literal(new h.LitError.NonDecimalFloat(base)).diag!.span.span_labels[0][0]===span,"base label");
let panics=0;
try{integer("");}catch{panics++;}
try{literal(new h.LitError.NonDecimalFloat(10));}catch{panics++;}
check(panics===2,"invalid suffix and base");
for(const base of [2,8,10,16]){
    const limit=literal(new h.LitError.IntTooLarge(base)).diag!.args.get("limit");
    const expected=(base===2?"0b":base===8?"0o":base===16?"0x":"")+340282366920938463463374607431768211455n.toString(base);
    check(limit===expected,"u128 "+base);
}
const emitted=m.report_lit_error(sess,new h.LitError.IntTooLarge(16),span);
check(emitted===proof&&cx.emitted?.line()===reportLine,"emission and guarantee");
/* warn */
const saved=cx.saved!;
check(saved.diag!.emitted_at.line===warningLine,"warning call site");
check(cx.name==="unstable_syntax_pre_expansion"&&saved.diag!.children.length===3,"warning state");
check(String(saved.diag!.children[0].messages[0][0]).includes("#76560"),"feature lookup");
check(String(saved.diag!.children[2].messages[0][0]).includes("#154045"),"future issue");
let conversions=0;
class Message {constructor(readonly text:string){} into(){conversions++;return this.text;}}
const err=m.feature_err_issue(sess,feature,new h.SpanList([second,span]),{Library:null},new Message("feature error"),at);
check(conversions===1&&saved.diag===null&&cx.saved===null,"steal, cancel and Into");
check(err.diag!.span.primary_spans[0]===span&&err.diag!.emitted_at.line===31&&Number(err.diag!.code)===658,"feature error location");
check(err.diag!.children.length===0,"stable mode");
nightly=true;
sess.opts.unstable_opts.ui_testing=true;
const enabled=m.feature_err(sess,feature,new h.SpanList([second]),new Message("x"),at);
check(enabled.diag!.children.length===3&&String(enabled.diag!.children[2].messages[0][0]).includes("YYYY-MM-DD"),"UI compiler date");
const rustc=m.feature_err_unstable_feature_bound(sess,symbol("rustc_attrs"),new h.SpanList([]),new Message("x"),at);
check(rustc.diag!.children.length===1&&!rustc.diag!.span.primary_spans.length,"rustc attrs");
sess.opts.unstable_opts.ui_testing=false;
const bound=m.feature_err_unstable_feature_bound(sess,feature,new h.SpanList([span]),new Message("x"),at);
check(bound.diag!.children.length===(hasDate?2:1),"compiler date");
const cli=api.Diag.new(handle,error,"manual",at);
m.add_feature_diagnostics_for_issue(cli,sess,feature,{Library:NonZero.new(7)},true,span);
check(String(cli.diag!.children[0].messages[0][0]).includes("#7"),"nonzero issue");
const inject=api.Diag.new(handle,error,"manual",at);
m.add_feature_diagnostics_for_issue(inject,sess,feature,{Library:null},false,span);
check(suggestion(inject)==="#![feature(generic_const_exprs)]\n","source injection");
const path=BytePath.from(new Uint8Array([0x61,0xff,0x62]));
check(d.FileWriteFail_into_diag({path,err:"錯誤"},handle,error,at).diag!.args.get("path")==="a�b","path display");
const stack=d.StackProtectorNotSupportedForTarget_into_diag({stack_protector:api.StackProtector.Strong,target_triple:{debug_tuple(){return "json-42";}}},handle,error,at).diag!;
check(stack.args.get("target_triple")==="json-42"&&stack.args.get("stack_protector")==="strong","target");
check(d.SplitDebugInfoUnstablePlatform_into_diag({debuginfo:api.SplitDebuginfo.Unpacked},handle,error,at).diag!.args.get("debuginfo")==="unpacked","split debug info");
const char=d.InvalidCharacterInCrateName_into_diag({span:null,character:"'",crate_name:feature,suggestion:{suggested_name:"my_crate"}},handle,error,at).diag!;
check(char.args.get("character")==="'\\''"&&char.children.length===2,"debug char");
const apple=d.AppleDeploymentTarget_into_diag({tag:m.AppleDeploymentTarget.Invalid,env_var:"OS",error:{to_string(){return "bad int";}}},handle,error,at).diag!;
check(apple.args.get("error")==="bad int","parse error");
const skipped=d.SkippingConstChecks_into_diag({unleashed_features:[
    {tag:m.UnleashedFeatureHelp.Named,span,gate:feature},{tag:m.UnleashedFeatureHelp.Unnamed,span:second}
]},handle,error,at).diag!;
check(skipped.children.length===2&&skipped.children[1].span.primary_spans[0]===second,"ordered helpers");
console.log("ok");
`;

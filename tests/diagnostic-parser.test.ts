import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,realpathSync,rmSync,existsSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve,relative,dirname} from "node:path";
import {derivedReports} from "../src/diagnostic-reports";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {deriveRegistration} from "./derivation";
import {auditProbe,buildProbe} from "./native-audit";

const root=realpathSync(resolve(import.meta.dir,"../compiler")),original=join(dirname(root),"output");
const file=join(root,"rustc_parse/src/diagnostics.rs"),src=readFileSync(file,"utf8");
const options=sourceOptions(["--compiler-targets"]),q=JSON.stringify;
const paths=async(out:string)=>(await Bun.file(join(out,"tsconfig.json")).json())
  .compilerOptions.paths as Record<string,string[]>;

test("parser diagnostics preserve token classification, character escaping and independent edits",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-diagnostic-parser-"));
  try{
    const sys=join(dir,"library"),dep=join(dir,"tracing-0.1.0");
    for(const name of ["core","alloc","std"])await Bun.write(join(sys,name,"Cargo.toml"),
      '[package]\nname="'+name+'"\nversion="1.0.0"\nedition="2021"\n'+
      (name==="std"?'[dependencies]\ncore={path="../core"}\nalloc={path="../alloc"}\n':""));
    await Bun.write(join(sys,"std/src/lib.rs"),"pub use core::fmt; pub use alloc::borrow;");
    await Bun.write(join(sys,"alloc/src/lib.rs"),"pub mod borrow;");
    await Bun.write(join(sys,"alloc/src/borrow.rs"),"pub enum Cow<'a,B> { Borrowed(&'a B), Owned(B) }");
    await Bun.write(join(sys,"core/src/lib.rs"),"pub mod fmt;");
    await Bun.write(join(sys,"core/src/fmt.rs"),"pub trait Debug { fn fmt(&self,f:&mut Formatter<'_>)->Result; }");
    await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="tracing"\nversion="0.1.0"\nedition="2021"\n');
    await Bun.write(join(dep,"src/lib.rs"),"mod macros;");
    await Bun.write(join(dep,"src/macros.rs"),`#[macro_export] macro_rules! debug {
      ($($t:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::DEBUG, $($t)*) };
    }`);
    const previous=await paths(original);
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),providers=new Map<string,string>();
      const index=moduleIndex(root,out,hostCfg(arch,"linux"),await deriveRegistration(dir),sys,[dep],undefined,undefined,undefined,options.targets);
      const target=index.target(file),api=target.replace(/\.ts$/,".api.ts"),derive=target.replace(/\.ts$/,".derive.ts");
      const r=index.resolver(file,target,dep=>{
        const path=join(original,relative(out,index.target(dep)));
        if(!existsSync(path))return;
        const code=readFileSync(path,"utf8");
        providers.set(dep,code);
        return code;
      },true);
      const ts=translate(src,target,r);
      expect(similarity(src,ts)).toBeGreaterThanOrEqual(.60);
      expect(ts).toContain("input.is_special_ident()");
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts],...providers]));
      const methods=readFileSync(derive,"utf8");
      expect(methods.match(/(?:add_to_diag|into_diag)</g)?.length).toEqual(321);
      expect(methods.match(/^export function \w+_fmt\(/gm)?.length).toEqual(3);
      expect(methods.match(/^export function \w+_clone\(/gm)?.length).toEqual(5);
      const extra=index.target(join(root,"rustc_span/src/symbol.rs")).replace(/\.ts$/,".printer.ts");
      const printed=readFileSync(extra,"utf8"),symbol=readFileSync(join(root,"rustc_span/src/symbol.rs"),"utf8");
      const start=symbol.indexOf("pub enum IdentPrintMode {");
      const end=symbol.indexOf("\n}",symbol.indexOf("impl fmt::Display for IdentPrinter {",start))+2;
      expect(printed).toContain("export class IdentPrinter");
      expect(similarity(symbol.slice(start,end),printed)).toBeGreaterThanOrEqual(.60);
      const global:Record<string,string[]>={};
      for(const [k,v] of Object.entries(previous))global[k]=v.map(path=>resolve(original,path));
      for(const [k,v] of Object.entries(await paths(out)))global[k]=v.map((path,i)=>{
        const local=resolve(out,path);
        return existsSync(local)?local:resolve(original,previous[k]?.[i]??path);
      });
      // A reexport and the underlying declaration must keep the same
      // identity when the two generated trees overlap.
      for(const paths of Object.values(global))for(const [i,path] of paths.entries()){
        if(!path.endsWith(".types.d.ts")||!path.startsWith(out+"/"))continue;
        const prior=join(original,relative(out,path));
        if(!existsSync(prior))continue;
        const declarations=readFileSync(prior,"utf8").split("\n");
        const current=readFileSync(path,"utf8").split("\n");
        if(current.every(line=>!line.trim()||declarations.includes(line)))paths[i]=prior;
      }
      const config=join(dir,"tsconfig.json"),main=join(dir,"main.ts");
      await Bun.write(config,JSON.stringify({compilerOptions:{paths:global}}));
      await Bun.write(main,[
        'import * as m from '+q(target.slice(0,-3))+';',
        'import * as api from '+q(api.slice(0,-3))+';',
        'import {IdentPrinter,IdentPrintMode} from '+q(extra.slice(0,-3))+';',
        'import {Location} from "@rc2ts/host";',
        program.replace("CARGO_RUN",String(arch==="arm64"))
      ].join("\n"));
      for(const entry of [target,api,derive,extra]){
        const audit=auditProbe(dir,entry,config);
        expect(audit.causes,audit.log).toBe(0);
      }
      const {probe,causes,log}=buildProbe(dir,main,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,"--tsconfig-override="+config,main],[probe]]){
        const env={...process.env};delete env.CARGO_CRATE_NAME;
        if(arch==="arm64")env.CARGO_CRATE_NAME="sample";
        const run=Bun.spawnSync(cmd,{cwd:dir,env});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("ok\n");
      }
      const emit=(text:string)=>derivedReports(rustTokens(text,true),r.recordIndex!);
      const renamed=emit(src.replace(/\bExpectedIdentifier\b/g,"MissingIdentifier"));
      expect(renamed).toContain("function MissingIdentifier_into_diag");
      expect(renamed).toContain("ExpectedIdentifierFound_add_to_diag(ExpectedIdentifierFound_new(");
      for(const [before,after] of [
        ["self.token","self.span"],["token.is_special_ident()","token.is_used_keyword()"],
        ["InvisibleOrigin::MetaVar(kind)","InvisibleOrigin::ProcMacro"],
        ['code("mut ", "const ")','code("mut ", 2)'],
        ["#[applicability] Applicability","#[applicability] Span"],
        ["orig_token: Token","orig_token: Ident"],
        ["s.shrink_to_lo()","s.shrink_to_hi()"],
        ["let c = format!(\"{c:?}\")","let c = format!(\"{c}\")"],
        ["fn full_string(self)","fn full_string(&self)"],
        ["#[derive(Clone, Copy, Debug, PartialEq, Eq)]","#[derive(Clone, Copy, Debug, PartialEq)]"],
        ["use std::borrow::Cow","use rustc_ast::Cow"],
        ["pub spans: Vec<Span>","pub spans: Vec<Symbol>"]
      ]){
        expect(src).toContain(before);
        expect(()=>emit(src.replace(before,after))).toThrow();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},180000);
const program=`
import {FormatBuffer,type Formatter} from "@rc2ts/atomic-words";
const at=Location.caller("match.rs",42,7),level={} as api.Level,dcx={} as api.DiagCtxtHandle<"diag">;
function check(x:boolean,caseName:string){if(!x)throw Error(caseName);}
class Site{
    constructor(readonly start:number,readonly end:number,readonly generated:boolean){}
    fmt(f:Formatter){return f.write_str("site");}
    lo(){return this.start;} hi(){return this.end;} is_empty(){return this.start===this.end;}
    ctxt(){return {outer_expn_data(){return {call_site:range(0,100)};}};}
    in_derive_expansion(){return this.generated;}
    overlaps_or_adjacent(other:api.Span){return this.start<=other.hi()&&other.lo()<=this.end;}
    overlaps(other:api.Span){return this.start<other.hi()&&other.lo()<this.end;}
    shrink_to_lo(){return range(this.start,this.start);} shrink_to_hi(){return range(this.end,this.end);}
}
function range(lo:number,hi:number,generated=false):api.DebugSpan{return new Site(lo,hi,generated) as Site & api.DebugSpan;}
const a=range(1,5),b=range(7,9),c=range(13,14);
function suggestions(x:api.Diag<"diag">){
    const result=x.diag!.suggestions;
    if(result.tag!=="Enabled")throw Error("enabled suggestions");
    return result.data;
}
const multi=m.ExpectedMutOrConstInRawPointerType_into_diag({span:a,after_asterisk:b},dcx,level,at);
const choice=suggestions(multi)[0];
check(suggestions(multi).length===1&&choice.style==="ShowAlways"&&choice.applicability==="HasPlaceholders"&&
    choice.substitutions.length===2&&choice.substitutions[0].parts[0].snippet==="mut "&&
    choice.substitutions[1].parts[0].snippet==="const ","alternate substitutions");
const suppressed=m.ExpectedMutOrConstInRawPointerType_into_diag({span:a,after_asterisk:range(4,8,true)},dcx,level,at);
check(!suggestions(suppressed).length,"derive expansion");
const pair=range(1,3),spans=[c,a,pair,b];
const forHead=m.ParenthesesInForHead_into_diag({span:spans,sugg:{left:a,right:c}},dcx,level,at);
const primary=forHead.diag!.span.primary_spans;
check(spans[0]===c&&primary[0]===pair&&primary[1]===a&&primary[3]===c,"cloned primary spans");
check(suggestions(forHead)[0].substitutions[0].parts.length===2,"single multipart edit");
check(suggestions(m.TildeAsUnaryOperator_into_diag({_0:a},dcx,level,at))[0].substitutions[0].parts[0].snippet==="!","tuple struct");
const braces=m.ExprParenthesesNeeded_surrounding(c,"a","comparison");
check(braces.left.lo()===c.lo()&&braces.right.lo()===c.hi(),"private input constructor");
m.ExprParenthesesNeeded_add_to_diag(braces,multi);
check(suggestions(multi).length===2,"local constructor");
const word=m.KwBadCase_into_diag({span:a,kw:"let",case:m.Case.Lower},dcx,level,at);
check(word.diag!.args.get("case")==="lowercase","IntoDiagArg");
const help=m.HelpUseLatestEdition_new();
const cargo=CARGO_RUN;
check(help.tag===(cargo?m.HelpUseLatestEdition.Cargo:m.HelpUseLatestEdition.Standalone)&&
    help.edition===api.LATEST_STABLE_EDITION,"edition provider");
m.HelpUseLatestEdition_add_to_diag(help,word);
check(word.diag!.children[0].messages[0][0]===(cargo?'set \x60edition = "2024"\x60 in \x60Cargo.toml\x60':'pass \x60--edition 2024\x60 to \x60rustc\x60'),"render edition");
const clone=m.MaybeComparison_clone({span:a});
check(clone.span===a,"struct Copy");
m.ForbiddenLetReason_add_to_diag({tag:m.ForbiddenLetReason.OtherForbidden},multi);
check(multi.diag!.children.length===0,"unit variant with no helper");
const copy=m.ForbiddenLetReason_clone(new m.ForbiddenLetReasonTuple(m.ForbiddenLetReason.NotSupportedOr,b));
m.ForbiddenLetReason_add_to_diag(copy,multi);
check(multi.diag!.children[0].span.primary_spans[0]===b,"tuple variant note");
const miss={similar_kw:"loop",span:b,is_incorrect_case:true};
const fmt=new FormatBuffer();
check(m.MisspelledKw_fmt(miss,fmt).ok&&fmt.text==='MisspelledKw { similar_kw: "loop", span: site, is_incorrect_case: true }',"sibling Debug");
class Hidden{constructor(readonly first:string,readonly second:api.Span){}}const bad=[new Hidden("\\u202e",a),new Hidden("\\u2066",b)];
const flow=m.HiddenUnicodeCodepointsDiag_into_diag({
    label:"literal",count:2,span_label:c,labels:{spans:bad},sub:{tag:m.HiddenUnicodeCodepointsDiagSub.Escape,spans:bad}
},dcx,level,at);
const edits=suggestions(flow);
check(flow.diag!.span.span_labels[1][1]==="'\\\\u{202e}'"&&edits.length===2&&edits[0].style==="HideCodeAlways"&&
    edits[1].substitutions[0].parts[1].snippet==="\\\\u{2066}","escaped text flow controls");
for(const is_doc_comment of [true,false]){
    const d=m.HiddenUnicodeCodepointsDiag_into_diag({
        label:"literal",count:2,span_label:c,labels:null,sub:{tag:m.HiddenUnicodeCodepointsDiagSub.NoEscape,spans:bad,is_doc_comment}
    },dcx,level,at).diag!;
    check(d.args.get("escaped")==="'\\\\u{202e}', '\\\\u{2066}'"&&d.children.length===3,"unescaped characters");
}
check(api.debug_char("'")==="'\\\\''"&&api.debug_char('"')==="'\\x22'"&&api.debug_char("🦀")==="'🦀'","Rust char formatting");
class Label{
    constructor(readonly text:string,readonly keyword=false){}
    as_str(){return this.text;}
    to_string(){return this.text;}
    to_ident_string(){return this.text;}
    is_path_segment_keyword(){return this.keyword;}
}
function symbol(text:string,keyword=false){return new Label(text,keyword) as Label & api.Symbol;}
const list=["one","two","three"];
check(api.fluent_value({tag:"StrListSepByAnd",data:list})==="one, two, and three"&&list.length===3,"owned list");
check(api.fluent_value({tag:"Number",data:-2147483648})===-2147483648,"i32 lower bound");
let overflow=false;
try{api.fluent_value({tag:"Number",data:2147483648});}catch{overflow=true;}
check(overflow,"i32 overflow rejected");
const field=new Label("path") as Label & api.Ident;
m.UseDerefMacro_add_to_diag({field:{first:a,second:field},before:b,after:c},word);
check(suggestions(word)[1].substitutions[0].parts[0].snippet==="path: ","optional field insertion");
m.FnTraitMissingParen_add_to_diag({span:a},word);
check(suggestions(word)[2].style==="HideCodeInline","short suggestion");
type Kind=api.Token["kind"];
type Ast=Extract<Kind,{tag:api.token.NtIdent|api.token.NtLifetime}>["ident"];
class Macro{readonly tag=api.InvisibleOrigin.MetaVar;constructor(readonly kind:api.MetaVarKind){}}
class Internal{
    constructor(readonly local=false){}
    ctxt(){return {dollar_crate_name:()=>this.local?symbol("crate",true):symbol("name")};}
}
let calls="";
function lex(kind:Kind,role=0){
    const token={
        kind,span:new Internal() as Internal & Ast["span"],
        is_special_ident(){calls+="S";return role===1;},
        is_used_keyword(){calls+="K";return role===2;},
        is_unused_keyword(){calls+="U";return role===3;}
    };
    return token as typeof token & api.Token;
}
function expected(token:api.Token){
    calls="";
    return m.ExpectedIdentifier_into_diag({span:a,token,suggest_raw:{span:a,ident_name:"if"},
        suggest_remove_comma:{span:b},help_cannot_start_number:{num_span:c}},dcx,level,at);
}
for(const role of [0,1,2,3]){
    const token=lex(new api.NameToken(api.token.Ident,symbol("if"),api.IdentKind.Normal),role);
    const e=expected(token),d=e.diag!;
    check(calls===(role===1?"S":role===2?"SK":"SKU")&&d.args.get("token")==="if","ordered token tests");
    const actual=d.span.span_labels[0][1]; check(actual===(role===0?"expected identifier":role===1?"expected identifier, found reserved identifier":role===2?"expected identifier, found keyword":"expected identifier, found reserved keyword"),"token labels");
    check(suggestions(e)[0].substitutions[0].parts[0].snippet==="r#"&&suggestions(e)[1].substitutions[0].parts[0].snippet===""&&
        d.children.length===1,"ordered token recovery");
}
type Lit=ConstructorParameters<typeof api.LiteralToken>[0];
class Literal { to_string(){return "42";} }
const literal=new Literal() as Literal & Lit;
const number=expected(lex(new api.LiteralToken(literal))).diag!;
check(number.args.get("token")==="42"&&number.children[0].span.primary_spans[0]===c,"literal and number help");
const doc=lex(new api.DocToken(api.CommentKind.Block,api.AttrStyle.Inner,symbol("doc")));
check(expected(doc).diag!.args.get("token")==="/*!doc*/","doc token");
check(api.token_to_string(lex(new api.DocToken(api.CommentKind.Line,api.AttrStyle.Outer,symbol("ß"))))==="///ß","line doc");
check(api.token_to_string(lex(new api.DocToken(api.CommentKind.Line,api.AttrStyle.Inner,symbol("x"))))==="//!x","inner doc");
check(api.token_to_string(lex(new api.DocToken(api.CommentKind.Block,api.AttrStyle.Outer,symbol("doc"))))==="/**doc*/","outer doc");
check(api.doc_comment_to_string({tag:api.DocFragmentKind.Raw,span:a},api.AttrStyle.Inner,symbol('a"b'))==='#![doc = "a\\\\"b"]',"raw doc");
const semi=m.ExpectedSemi_into_diag({span:a,token:doc,unexpected_token_label:b,
    sugg:{tag:m.ExpectedSemiSugg.AddSemi,_0:c,_1:"HasPlaceholders"}},dcx,level,at);
check(suggestions(semi)[0].applicability==="HasPlaceholders"&&semi.diag!.span.span_labels[0][0]===b,"dynamic applicability");
class Meta{
    fmt(f:Formatter){return f.write_str("Ty");}
    eq(other:api.MetaVarKind){return other instanceof Meta;}
}
const meta=new Meta() as Meta & api.MetaVarKind;
const invisible=lex(new api.InvisibleToken(api.token.OpenInvisible,new Macro(meta)));
const hidden=expected(invisible).diag!;
check(!hidden.args.has("token")&&hidden.span.span_labels[0][1]==="expected identifier, found metavariable","metavariable");
const desc=m.TokenDescription_from_token(invisible)!;
const copied=m.TokenDescription_clone(desc),out=new FormatBuffer();
check(copied!==desc&&m.TokenDescription_eq(copied,desc)&&!m.TokenDescription_eq(desc,{tag:m.TokenDescription.Keyword})&&
    m.TokenDescription_fmt(copied,out).ok&&out.text==="MetaVar(Ty)","derived tuple Debug and Eq");
const unexpected=m.UnexpectedTokenAfterStructName_new(b,lex(new api.FixedToken(api.token.PathSep)));
check(unexpected.tag===m.UnexpectedTokenAfterStructName.Other&&unexpected.token==="::","punctuation");
check(api.token_to_string(lex(new api.NameToken(api.token.Lifetime,symbol("'a"),api.IdentKind.Raw)))==="'r#a","raw lifetime");
check(api.token_to_string(lex(new api.NameToken(api.token.Ident,symbol("fn"),api.IdentKind.ForcedKeyword)))==="k#fn","forced keyword");
const ident={name:symbol("$crate"),span:new Internal() as Internal & Ast["span"]};
check(api.token_to_string(lex(new api.NtNameToken(api.token.NtIdent,ident as typeof ident & Ast,api.IdentKind.Normal)))==="::name","context-dependent crate path");
check(api.token_to_string(lex(new api.NameToken(api.token.Ident,ident.name,api.IdentKind.Normal)))==="$crate","unconverted token crate");
const local={name:ident.name,span:new Internal(true) as Internal & Ast["span"]};
check(IdentPrinter.for_ast_ident(local as typeof local & Ast,IdentPrintMode.Normal).to_string()==="crate","keyword crate");
const failure=Error("stop");
class Reject {
    text="";
    write_str(text:string){this.text+=text;return {ok:false as const,error:failure};}
}
import {FmtWriter} from "@rc2ts/compat";
const writer=new Reject();
const refused=IdentPrinter.new(symbol("wrong"),IdentPrintMode.RawLifetime,null).fmt(new FmtWriter(writer));
check(!refused.ok&&refused.error===failure&&writer.text==="'r#","first formatting failure");
let invalid=false;
try{IdentPrinter.new(symbol("wrong"),IdentPrintMode.RawLifetime,null).to_string();}
catch{invalid=true;}
check(invalid,"invalid lifetime");
console.log("ok");`;

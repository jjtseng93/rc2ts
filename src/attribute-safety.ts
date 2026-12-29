// External attributes supply the parser, hygiene context and source map.
// Match the safety cases and the two deferred FnOnce lint callbacks together.
import {bind,inside,print,read,type Captures} from "./choice-head";
import {groupEnd,rustTokens} from "./rust";
import {emitAttribute} from "./directive-diagnostic";
import {definition,distinct} from "./expansion-bridge";
import {binding} from "./flow-bindings";
import type {Row} from "./item-syntax";
import {signature,variantTags} from "./lint-handler";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {readDirective,type Directives} from "./use";

const q=(value:string)=>JSON.stringify(value);

function inputs(ctx:RecordIndex,a:Captures,source:string){
  const s=ctx.scope;
  const parser=definition(s,"AttributeParser","struct","rustc_attr_parsing::interface");
  const {origin,multi,provider,session,emit,errors}=emitAttribute(ctx,parser,[typeName(a.lint[0]),typeName(a.code[0])]);
  const span=definition(s,"Span","struct","rustc_span::span_encoding"),lib=span.parent?.();
  signature(span,"pub fn from_expansion(self)->bool");
  signature(lib,"pub fn edition(self)->edition::Edition");
  for(const name of ["shrink_to_lo","shrink_to_hi"])signature(lib,"pub fn "+name+"(self)->Span");
  const path=definition(s,"AttrPath","struct","rustc_attr_ir::attr");
  signature(path,"#[derive(Clone,Debug,StableHash,Encodable,Decodable)]pub struct AttrPath{pub segments:Box<[Symbol]>,pub span:Span,}");
  signature(path,"impl IntoDiagArg for AttrPath{fn full_string(self)->DiagArgValue{self.to_string().full_string()}}");
  const ast=definition(s,"Safety","enum","rustc_ast::ast");
  signature(ast,"pub enum Safety{Unsafe(Span),Safe(Span),Default,}");
  const attr=definition(s,"AttributeSafety","enum","rustc_attr_parsing::attributes");
  signature(attr,"pub enum AttributeSafety{Normal,Unsafe{note:&'static str,unsafe_since:Option<Edition>,},}");
  const edition=definition(attr,"Edition","enum","rustc_span::edition");
  need(ctx.load(edition)?.includes("export enum Edition {"),"missing edition provider");
  const should=definition(s,"ShouldEmit","enum","rustc_attr_parsing::context");
  signature(parser,"pub(crate) sess:&'sess Session,pub(crate) should_emit:ShouldEmit,");
  signature(parser,"#[track_caller]pub(crate) fn emit_err(&self,diag:impl for<'x> Diagnostic<'x>)->AttrErrorGuaranteed");
  const sess=binding(parser,"Session","struct").owner,dcx=binding(parser,"DiagCtxtHandle").owner;
  signature(sess,"pub fn dcx(&self)->DiagCtxtHandle<'_>");
  signature(sess,"pub fn source_map(&self)->&SourceMap");
  signature(binding(sess,"SourceMap","struct").owner,"pub fn span_to_snippet(&self,sp:Span)->Result<String,SpanSnippetError>");
  signature(dcx,"pub fn span_delayed_bug(self,sp:impl Into<MultiSpan>,msg:impl Into<Cow<'static,str>>,)->ErrorGuaranteed");
  const [lint,code]=[a.lint,a.code].map(([k])=>typeName(k));
  const builtin=binding(s,lint).owner;
  need(binding(s,code).owner===builtin&&[lint,code].every(n=>ctx.load(builtin)?.includes("export const "+n+" = new Lint("+q(n))),"missing attribute lints");
  const [at,second]=pair(ctx,source,"into_diag");
  const locations=pair(ctx,source,"emit_err");
  const first=a.arms.indexOf(a.error[0])<a.arms.indexOf(a.invalid[0])?0:1;
  const hard=locations[first],invalid=locations[1-first];
  const templates=messages(ctx,a);
  return `import type { DiagCtxtHandle, Level } from ${q(origin)};
import type { Session } from ${q(session)};
import { Diag } from ${q(provider)};
import type { MultipartSpan } from ${q(ctx.relative(errors,"state_api"))};
import { MultiSpan } from ${q(multi)};
import { ${lint}, ${code} } from ${q(ctx.link(builtin))};
import type { Edition } from ${q(ctx.link(edition))};
import { Location } from "@rc2ts/host";
export { ${lint}, ${code}, MultiSpan };
type RawSpan = import(${q(ctx.typeImport(s,["rustc_span","Span"],true))}).Span;
export type Span = RawSpan & {
    edition(): Edition; from_expansion(): boolean;
    shrink_to_lo(): MultipartSpan; shrink_to_hi(): MultipartSpan;
};
export interface AttrPath { span: Span; clone(): AttrPath; full_string(): string }
${variantTags(ast,"Safety","SafetyTag")}
export const Safety = {
    Safe(v0: Span): Safety { return { tag: SafetyTag.Safe, v0 }; },
    Unsafe(v0: Span): Safety { return { tag: SafetyTag.Unsafe, v0 }; },
    Default: { tag: SafetyTag.Default, v0: null } as const,
};
export type Safety = {tag: SafetyTag.Unsafe | SafetyTag.Safe; v0: Span} | {tag: SafetyTag.Default; v0: null};
${variantTags(attr,"AttributeSafety","AttributeSafetyTag")}
export const AttributeSafety = {
    Normal: { tag: AttributeSafetyTag.Normal, note: null, unsafe_since:null } as const,
    Unsafe(note:string, unsafe_since:Edition|null): AttributeSafety {
        return { tag: AttributeSafetyTag.Unsafe, note, unsafe_since };
    },
};
export type AttributeSafety = {tag: AttributeSafetyTag.Normal; note: null; unsafe_since:null} |
    {tag: AttributeSafetyTag.Unsafe; note: string; unsafe_since: Edition | null};
${variantTags(should,"ShouldEmit")}
export interface AttributeParser {
    readonly should_emit: ShouldEmit;
    readonly sess: {
        dcx(): { span_delayed_bug(span: Span, msg: string): void };
        source_map(): { span_to_snippet(span: Span): string | null };
    };
    emit_err(diag: Message): void;
}
${emit}export function then_lazy<T>(enabled:boolean, make:()=>T) {
    const value = enabled ? make() : null;
    return { map<R>(f:(x:T)=>R) { return value === null ? null : f(value); } };
}
type Suggestion = { left: MultipartSpan; right: MultipartSpan };
type Payload = { span: Span; suggestion: Suggestion | null };
export class Message {
    constructor(readonly payload:
        {kind:"${templates.hard}"|"${templates.lint}";span:Span;suggestion:Suggestion|null;name:null;attr_path:null;note:null} |
        {kind:"${templates.invalid}";span:Span;name:AttrPath;suggestion:null;attr_path:null;note:null} |
        {kind:"${templates.code}";attr_path:AttrPath;note:string;span:null;name:null;suggestion:null}) {}
    into_diag<A>(dcx: DiagCtxtHandle<A>, level:Level) {
        if(this.payload.kind==="${templates.hard}"){
            const diag = Diag.new(dcx, level, { inline: ${templates.hardTitle} }, ${hard});
            diag.span(this.payload.span);
            diag.span_label(this.payload.span, { inline: ${templates.hardLabel} });
            const parts = this.payload.suggestion;
            if (parts) diag.multipart_suggestion({ inline: ${templates.help} },
                [{span:parts.left,snippet:${templates.left}},{span:parts.right,snippet:${templates.right}}], "MachineApplicable");
            return diag;
        }
        if(this.payload.kind==="${templates.invalid}"){
            const diag = Diag.new(dcx, level, { inline: ${templates.invalidTitle} }, ${invalid});
            diag.note({ inline: ${templates.invalidNote} });
            diag.span(this.payload.span);
            diag.span_label(this.payload.span, { inline: ${templates.invalidLabel} });
            diag.arg("name", this.payload.name.full_string());
            return diag;
        }
        if(this.payload.kind==="${templates.lint}"){
            const diag = Diag.new(dcx, level, { inline: ${templates.title} }, ${at});
            diag.span_label(this.payload.span, { inline: ${templates.label} });
            const parts = this.payload.suggestion;
            if (parts) diag.multipart_suggestion({ inline: ${templates.help} },
                [{span:parts.left,snippet:${templates.left}},{span:parts.right,snippet:${templates.right}}], "MachineApplicable");
            return diag;
        }
        if(this.payload.kind==="${templates.code}"){
            const diag = Diag.new(dcx, level, { inline: ${templates.unsafe} }, ${second});
            diag.arg("attr_path", this.payload.attr_path.full_string());
            diag.arg("note", this.payload.note);
            diag.note({ inline: ${templates.note} });
            return diag;
        }
        throw Error("invalid diagnostic");
    }
}
export const diagnostics = {
    ${templates.suggestion}(parts: Suggestion) { return parts; },
    ${templates.hard}(value:Payload){return new Message({kind:"${templates.hard}",span:value.span,suggestion:value.suggestion,name:null,attr_path:null,note:null});},
    ${templates.invalid}({span,name}:{span:Span;name:AttrPath}){return new Message({kind:"${templates.invalid}",span,name,suggestion:null,attr_path:null,note:null});},
    ${templates.lint}(value:Payload){return new Message({kind:"${templates.lint}",span:value.span,suggestion:value.suggestion,name:null,attr_path:null,note:null});},
    ${templates.code}({attr_path,note}:{attr_path:AttrPath;note:string}){return new Message({kind:"${templates.code}",span:null,name:null,suggestion:null,attr_path,note});}
};
`;
}

function pair(ctx:RecordIndex,source:string,name:string){
  const offsets:number[]=[],tokens=rustTokens(source,false,offsets),result:Row=[];
  need(ctx.sourcePath,"missing caller location");
  tokens.forEach((t,i)=>{
    if(t===name&&tokens[i-1]==="."){
      const rows=source.slice(0,offsets[i]).split("\n");
      result.push("Location.caller("+q(ctx.sourcePath!)+", "+rows.length+", "+(Array.from(rows.at(-1)!).length+1)+")");
    }
  });
  need(result.length===2,"ambiguous diagnostic site");
  return result;
}

function literal(row:Row){
  const value=stringToken(row[0]);
  need(value!==undefined&&row.length===1,"string literal");
  return q(value);
}
function messages(ctx:RecordIndex,a:Captures){
  const s=ctx.scope;
  const item=(name:string)=>{
    const owner=definition(s,"diagnostics::"+name,"struct","rustc_attr_parsing::diagnostics");
    need(binding(owner,"Span").owner===binding(s,"Span").owner&&binding(owner,"AttrPath").owner===binding(s,"AttrPath").owner,"diagnostic input");
    return owner.source().items.get(name)!.row;
  };
  const [hard,lint,code,invalid,suggestion]=[a.error,a.warning,a.attribute,a.invalid,a.suggestion].map(([n])=>typeName(n));
  const h=read(item(hard),`#[derive(Diagnostic)]#[diag(@@title)] pub(crate) struct @error{
    #[primary_span]#[label(@@label)]pub span:Span,#[subdiagnostic]pub suggestion:Option<@suggestion>,}`,a);
  const l=read(item(lint),`#[derive(Diagnostic)]#[diag(@@title)]pub(crate) struct @warning{
    #[label(@@label)]pub span:Span,#[subdiagnostic]pub suggestion:Option<crate::diagnostics::@suggestion>,}`,a);
  const c=read(item(code),`#[derive(Diagnostic)]#[diag(@@title)]#[note(@@text)]pub(crate) struct @attribute{
    pub attr_path:AttrPath,pub note:&'static str,}`,a);
  const i=read(item(invalid),`#[derive(Diagnostic)]#[diag(@@title)]#[note(@@text)]pub(crate) struct @invalid{
    #[primary_span]#[label(@@label)]pub span:Span,pub name:AttrPath,}`,a);
  const p=read(item(suggestion),`#[derive(Subdiagnostic)]
    #[multipart_suggestion(@@help,applicability="machine-applicable")] pub(crate) struct @suggestion{
      #[suggestion_part(code=@@left)]pub left:Span,#[suggestion_part(code=@@right)]pub right:Span,
    }`,a);
  function template(row:Row,key?:string){
    const t=literal(row);
    need(!/[{}]/.test(key?t.replaceAll("{$"+key+"}",""):t),"invalid template reference");
    return t;
  }
  return {hard,lint,code,invalid,suggestion,hardTitle:template(h.title),hardLabel:template(h.label),
    title:template(l.title),label:template(l.label),help:template(p.help),left:template(p.left),right:template(p.right),
    unsafe:template(c.title,"attr_path"),note:template(c.text,"note"),invalidTitle:template(i.title,"name"),
    invalidLabel:template(i.label),invalidNote:template(i.text)};
}

export function attributeSafety(input:Row,index:()=>RecordIndex,source:string){
  if(!["AttributeSafety","EmitAttribute","Safety","FnMut","ShouldEmit","span_to_snippet"].every(k=>input.includes(k)))return;
  const ctx=index(),scope=ctx.scope,{uses}=scope.source(),t=input.filter(t=>!t.startsWith("//"));
  const end=uses.flat().length,d:Directives={uses:[],modules:[]};
  need(t.slice(0,end).join(" ")===uses.flat().join(" "),"attribute safety imports");
  for(const u of uses)need(readDirective(u,0,d)===u.length,"unsupported safety import");
  const head=read(t.slice(end),`impl<'sess> AttributeParser<'sess> {
    pub fn @method(&mut self,@path:&AttrPath,@span:Span,@actual:Safety,@expected:AttributeSafety,
      @emit:&mut impl FnMut(LintId,MultiSpan,EmitAttribute),){
      if matches!(self.should_emit,ShouldEmit::Nothing{..}){return;}
      match (@expected,@actual) @@arms
      if let AttributeSafety::Unsafe{note,..}=@expected {
        let @path=@path.clone();
        @emit(LintId::of(@code),@span.into(),EmitAttribute(Box::new(move|@dcx,@level,_|{
          diagnostics::@attribute{@path,note}.into_diag(@dcx,@level)
        })),)
      }
    }
  }`);
  // All four patterns are mutually exclusive. Require each once and allow
  // reordering, with or without trailing commas after the block bodies.
  const patterns=[
    "(AttributeSafety::Unsafe{..},Safety::Unsafe(..))|(AttributeSafety::Normal,Safety::Default)=>{}",
    "(AttributeSafety::Unsafe{unsafe_since,note:_},Safety::Default)=>@@missing",
    `(AttributeSafety::Normal,Safety::Unsafe(@unsafeSpan))=>{
      self.emit_err(crate::diagnostics::@invalid{span:@unsafeSpan,name:@path.clone(),});
    }`,
    "(_,Safety::Safe(..))=>{self.sess.dcx().span_delayed_bug(@span,@@why,);}",
  ];
  const arms=inside(head.arms);
  let env=head;
  for(let i=0;i<arms.length;){
    const arrow=arms.indexOf("=>",i);
    need(arrow>i&&arms[arrow+1]==="{","missing safety case");
    const end=groupEnd(arms,arrow+1),arm=arms.slice(i,end);
    const which=patterns.findIndex(p=>bind(arm,p,env));
    need(which>=0,"unsupported safety case");
    env=read(arm,patterns.splice(which,1)[0],env);
    i=end+Number(arms[end]===",");
  }
  need(!patterns.length,"incomplete safety cases");
  const edition=read(env.missing,`{
    let @pathSpan=@path.span;
    let @diagSpan=@span;
    let @emitError=match unsafe_since{
      None=>true,Some(unsafe_since)=>@pathSpan.edition()>=unsafe_since,
    };
    let mut @allowed=true;
    if @diagSpan.from_expansion()&&let Ok(mut @snippet)=self.sess.source_map().span_to_snippet(@diagSpan){
      @snippet.retain(|@ch|!@ch.is_whitespace());
      if @snippet.contains(@@contains)||@snippet.starts_with(@@prefix)&&@snippet.ends_with(@@suffix){
        @allowed=false;
      }
    }
    if @emitError @@hard else @@deferred
  }`,env);
  const hard=read(edition.hard,`{
    self.emit_err(crate::diagnostics::@error{
      span:@pathSpan,suggestion:@allowed.then(||{
        crate::diagnostics::@suggestion{left:@diagSpan.shrink_to_lo(),right:@diagSpan.shrink_to_hi(),}
      }),
    });
  }`,edition);
  const a=read(edition.deferred,`{
    @emit(LintId::of(@lint),@pathSpan.into(),EmitAttribute(Box::new(move|@dcx,@level,_|{
      diagnostics::@warning{
        span:@pathSpan,suggestion:@allowed.then(||(@diagSpan.shrink_to_lo(),@diagSpan.shrink_to_hi()))
          .map(|(left,right)|{crate::diagnostics::@suggestion{left,right,}}),
      }.into_diag(@dcx,@level)
    })),)
  }`,hard);
  const expected=new Set(["Safety","AttrPath","MultiSpan","Diagnostic","LintId",a.lint[0],a.code[0],"Span",
    "AttributeSafety","AttributeParser","EmitAttribute","ShouldEmit","diagnostics"]);
  need(d.uses.every(u=>!u.vis&&!u.glob&&!u.extern&&!u.selfImport&&u.path.at(-1)===u.local&&expected.delete(u.local))&&!expected.size,
    "missing attribute safety binding");
  const imports=d.uses.map(u=>u.local).filter(k=>k!=="Diagnostic").concat("then_lazy","SafetyTag","AttributeSafetyTag");
  distinct([...imports,"self","unsafe_since","note","attr_path_copy","left","right",
    ...[a.path,a.span,a.actual,a.expected,a.emit,a.pathSpan,a.diagSpan,a.emitError,a.allowed,a.snippet,a.dcx,a.level,a.unsafeSpan].map(([n])=>n)]);
  need(a.path[0]==="attr_path"&&/^'[^'\\]'$/u.test(a.suffix[0]),"unsupported safety fields");
  const suffixText=q(a.suffix[0].slice(1,-1));
  ctx.provide(scope,"inputs",inputs(ctx,a,source));
  return ['import { '+imports.join(", ")+' } from '+q(ctx.relative(scope,"inputs"))+';',
    ...input.filter(t=>t.startsWith("//")),

    print(a,`
export function @method(
    self:AttributeParser,@path:AttrPath,@span:Span,@actual:Safety,@expected:AttributeSafety,
    @emit:(id:LintId,sp:MultiSpan,attr:EmitAttribute)=>void
){
    if(self.should_emit===ShouldEmit.Nothing)return;
    if(@expected.tag===AttributeSafetyTag.Unsafe&&@actual.tag===SafetyTag.Unsafe||
       @expected.tag===AttributeSafetyTag.Normal&&@actual.tag===SafetyTag.Default){
    }else if(@expected.tag===AttributeSafetyTag.Unsafe&&@actual.tag===SafetyTag.Default){
        let {unsafe_since}=@expected
        let @pathSpan=@path.span;
        let @diagSpan=@span;

        let @emitError=unsafe_since===null?true:@pathSpan.edition()>=unsafe_since;

        let @allowed=true;
        if(@diagSpan.from_expansion()){
            let @snippet=self.sess.source_map().span_to_snippet(@diagSpan)
            if(@snippet!==null){
                @snippet=@snippet.replace(/\\p{White_Space}/gu,"");
                if(@snippet.includes(#contains)||@snippet.startsWith(#prefix)&&@snippet.endsWith(#suffix)){
                    @allowed=false;
                }
            }
        }
        if(@emitError){
            self.emit_err(diagnostics.@error({
                span:@pathSpan,
                suggestion:@allowed?diagnostics.@suggestion({
                    left:@diagSpan.shrink_to_lo(),
                    right:@diagSpan.shrink_to_hi(),
                }):null,
            }));
        }else{
            @emit(LintId.of(@lint), MultiSpan.from(@pathSpan),
                EmitAttribute.@lint((@dcx,@level,_)=>diagnostics.@warning({
                    span:@pathSpan,
                    suggestion:then_lazy(@allowed,()=>[@diagSpan.shrink_to_lo(),@diagSpan.shrink_to_hi()] as const)
                    .map(([left,right])=>diagnostics.@suggestion({left,right})),
                }).into_diag(@dcx,@level))
            )
        }
    }else if(@expected.tag===AttributeSafetyTag.Normal&&@actual.tag===SafetyTag.Unsafe){
        let @unsafeSpan=@actual.v0;
        self.emit_err(diagnostics.@invalid({span:@unsafeSpan,name:@path.clone()}));
    }else if(@actual.tag===SafetyTag.Safe){
        self.sess.dcx().span_delayed_bug(@span,#why);
    }

    if(@expected.tag===AttributeSafetyTag.Unsafe){
        let {note}=@expected;
        let attr_path_copy=@path.clone();
        @emit(LintId.of(@code),MultiSpan.from(@span),
            EmitAttribute.@code((@dcx,@level,_)=>diagnostics.@attribute({attr_path:attr_path_copy,note}).into_diag(@dcx,@level))
        )
    }
}
`).replace(/#(why|contains|prefix|suffix)/g,(_,k)=>k==="suffix"?suffixText:literal(a[k]))].join("\n");
}

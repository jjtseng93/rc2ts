// Compile the owned diagnostic state used by hand-written Diagnostic
// implementations. Span labels and the primary span are separate in Rust.
import {binding} from "./flow-bindings";
import {parts,type Row} from "./item-syntax";
import {api,verifyEvent} from "./linked-schema";
import {signature} from "./lint-handler";
import {decl,members} from "./receiver-types";
import {recordFields} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,shape} from "./record-repetitions";
import {recordInitializer} from "./record-syntax";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

const quote=(s:string)=>JSON.stringify(s);
function record(scope:RecordScope,id:string,expected:Record<string,string>){
  const d=decl(binding(scope,id,"struct")),row=d.row;
  const fields=recordFields(row.slice(d.start+3,-1));
  need(fields.size===Object.keys(expected).length,"unexpected fields in "+id);
  const types:Row=[];
  for(const [key,f] of fields){
    need(!f.initial&&Object.hasOwn(expected,key)&&expected[key]===f.type.join(""),"unexpected "+id+"."+key);
    const type=f.type.join("").replace("Cow<'static,str>",'Cow<"static", str>').replace("(", "[").replace(")","]");
    types.push("    "+key+": "+type+",");
  }
  return {source:row.join(" "),ts:"export interface "+id+" {\n"+types.join("\n")+"\n}",fields};
}

function multispan(ctx:RecordIndex,s:RecordScope,span:string){
  const b=binding(s,"MultiSpan","struct"),d=record(s,b.name,{
    primary_spans:"Vec<Span>",span_labels:"Vec<(Span,DiagMessage)>",span_context:"Vec<Span>"
  });
  const make=api(b,"new"),push=api(b,"push_span_label");
  requireShape(make,"fn new()->MultiSpan{MultiSpan{primary_spans:vec![],span_labels:vec![],span_context:vec![]}}",{});
  requireShape(push,"fn push_span_label(&mut self,span:Span,label:impl Into<DiagMessage>){self.span_labels.push((span,label.into()));}",{});
  signature(s,"use rustc_span::Span;");
  const source=["use rustc_span::Span;",d.source,"impl MultiSpan { pub",...make,"pub",...push,"}"].join(" ");
  const ts=[
    'import {Span} from '+quote(span)+';',
    'import {Vec, DiagMessage, Into} from "@rc2ts/host";',
    d.ts,
    'export const MultiSpan = {',
    '    new(): MultiSpan { return { '+[...d.fields.keys()].map(k=>k+": []").join(", ")+' }; },',
    '    push_span_label(self: MultiSpan, span: Span, label: Into<DiagMessage>) {',
    '        self.span_labels.push([span, label]);',
    '    }',
    '};',''
  ].join("\n");
  checkSimilarity(s.id+"::MultiSpan",source,ts);
  return ctx.provide(s,"labels",ts);
}

// The declarative macro duplicates the argument types and forwards each
// parameter in order. Verify both arms of its output before instantiation.
function forwarding(s:RecordScope,receiver:string,key:string){
  signature(s,`macro_rules! with_fn {
    { $with_f:ident, $(#[$attrs:meta])* pub fn $f:ident(&mut $self:ident, $($name:ident: $ty:ty),* $(,)?) -> &mut Self { $($body:tt)* } } => {
      $(#[$attrs])* pub fn $f(&mut $self, $($name: $ty),*) -> &mut Self { $($body)* }
      $(#[$attrs])* #[doc = concat!("See [\u0060Diag::", stringify!($f), "()\u0060].")]
      pub fn $with_f(mut $self, $($name: $ty),*) -> Self { $self.$f($($name),*); $self }
    };
  }`);
  for(const {row} of s.source().implementations){
    const i=row.indexOf("{");
    if(!shape(row.slice(0,i),"impl<'a> @r<'a>",{r:receiver}))continue;
    for(const m of members(row,i)){
      const t=m.row;if(t[0]!=="with_fn"||t[3]!==key)continue;
      const head=t.slice(5,-1);
      requireShape(head,"pub fn span_label(&mut self,span:Span,label:impl Into<DiagMessage>)->&mut Self "+
        "{self.span.push_span_label(span,label.into());self}",{});
      const args=parts(head.slice(4,head.indexOf(")"))).slice(1),names=args.map(x=>x[0]);
      return head.join(" ")+" pub fn "+key+"(mut self,"+args.map(x=>x.join(" ")).join(",")+
        ")->Self{self."+head[2]+"("+names.join(",")+");self}";
    }
  }
  throw SyntaxError("missing diagnostic forwarder");
}

function diagnosticLocation(s:RecordScope){
  const b=binding(s,"DiagLocation"),d=record(s,b.name,{file:"Cow<'static,str>",line:"u32",col:"u32"});
  const from=api(b,"from_location"),caller=api(b,"caller");
  requireShape(from,"fn from_location(loc:&'static panic::Location<'static>)->Self{DiagLocation{file:loc.file().into(),line:loc.line(),col:loc.column()}}",{});
  requireShape(caller,"fn caller()->Self{Self::from_location(panic::Location::caller())}",{});
  signature(s,"#[track_caller] pub fn caller()->Self{Self::from_location(panic::Location::caller())}");
  const source=[d.source,"impl DiagLocation { pub",...from,"pub",...caller,"}"].join(" ");
  const ts=[d.ts,"export const DiagLocation = {",
    "    from_location(loc: panic.Location): DiagLocation {",
    "        return {file: loc.file(), line: loc.line(), col: loc.column()};",
    "    },",
    "    caller(at: Loc): DiagLocation { return DiagLocation.from_location(at); }",
    "};"].join("\n");
  return {source,ts};
}
function innerState(s:RecordScope){
  const b=binding(s,"DiagInner"),d=record(s,b.name,{
    level:"Level",messages:"Vec<(DiagMessage,Style)>",code:"Option<ErrCode>",span:"MultiSpan",children:"Vec<Subdiag>",
    suggestions:"Suggestions",args:"DiagArgMap",is_lint:"Option<IsLint>",long_ty_path:"Option<PathBuf>",emitted_at:"DiagLocation"
  });
  const make=api(b,"new"),many=api(b,"new_with_messages");
  requireShape(make,"fn new<M:Into<DiagMessage>>(level:Level,message:M)->Self{DiagInner::new_with_messages(level,vec![(message.into(),Style::NoStyle)])}",{});
  for(const constructor of [make,many])signature(s,"#[track_caller] pub "+constructor.join(" "));
  const open=many.indexOf("{");
  requireShape(many.slice(0,open+3),"fn new_with_messages(level:Level,messages:Vec<(DiagMessage,Style)>)->Self{DiagInner{",{});
  need(many.slice(-2).join("")==="}}","invalid state initializer");
  const init=recordInitializer(many.slice(open+3,-2),d.fields.keys());
  need(!init.base,"diagnostic update");
  const entries=init.fields.map(({key,value,shorthand})=>{
    const v=value.join("");
    if(shorthand&&["messages","level"].includes(key))return key;
    if(v==="None"&&d.fields.get(key)!.type[0]==="Option")return key+": None";
    if(v==="vec![]"&&d.fields.get(key)!.type[0]==="Vec")return key+": []";
    if(v==="Suggestions::Enabled(vec![])"&&d.fields.get(key)!.type[0]==="Suggestions")return key+": Suggestions.Enabled([])";
    if(v==="DiagLocation::caller()"&&d.fields.get(key)!.type[0]==="DiagLocation")return key+": DiagLocation.caller(at)";
    if(v==="MultiSpan::new()"&&d.fields.get(key)!.type[0]==="MultiSpan"||v==="Default::default()"&&d.fields.get(key)!.type[0]==="DiagArgMap")
      return key+": "+v.replace("::",".");
    throw SyntaxError("unsupported diagnostic initializer "+key);
  });
  const source=[d.source,"impl DiagInner { pub",...make,"pub",...many,"}"].join(" ");
  const ts=[d.ts,"export const DiagInner = {",
    "    new<M extends Into<DiagMessage>>(level: Level, message: M, at: Loc): DiagInner {",
    "        return DiagInner.new_with_messages(level, [[message, Style.NoStyle]], at);",
    "    },",
    "    new_with_messages(level: Level, messages: Vec<[DiagMessage, Style]>, at: Loc): DiagInner {",
    "        return {\n            "+entries.join(",\n            ")+"\n        };",
    "    }","};"].join("\n");
  return {source,ts};
}

export function diagnosticState(ctx:RecordIndex){
  const {scope}=ctx,b=binding(scope,"Diag","struct"),s=b.owner,diag=decl(b);
  const inner=innerState(s),loc=diagnosticLocation(s);
  requireShape(diag.row.slice(diag.start),"struct Diag<'a>{pub dcx:DiagCtxtHandle<'a>,diag:Option<Box<DiagInner>>,}",{});
  const make=api(b,"new");
  requireShape(make,"fn new(dcx:DiagCtxtHandle<'a>,level:Level,message:impl Into<DiagMessage>)->Self{Self::new_diagnostic(dcx,DiagInner::new(level,message))}",{});
  signature(s,"#[track_caller] pub "+make.join(" "));
  const funcs=s.source().implementations.flatMap(({row})=>{
    const pos=row.indexOf("{");
    if(!shape(row.slice(0,pos),"impl<'a> Diag<'a>",{}))return [];
    return [...members(row,pos)].filter(d=>d.row[d.start+1]==="new_diagnostic");
  });
  need(funcs.length===1,"diagnostic constructor");
  const start=funcs[0].row.slice(funcs[0].start),event=start.indexOf("debug");
  need(event>0&&start[event+2]==="("&&start[event+4]===")","debug message");
  requireShape(start.slice(0,event),"fn new_diagnostic(dcx:DiagCtxtHandle<'a>,diag:DiagInner)->Self{",{});
  requireShape(start.slice(event+4),"); Self{dcx,diag:Some(Box::new(diag))}}",{});
  const message=start[event+3];
  need(/^"[^"\\]*"$/.test(message),"unsupported event");
  verifyEvent(s,"debug",[message]);
  const forwarded=forwarding(s,"Diag","with_span_label");
  const {owner:messages}=binding(s,"MultiSpan","struct");
  signature(messages,"pub type DiagArgMap=FxIndexMap<DiagArgName,DiagArgValue>;");
  signature(binding(s,"Suggestions").owner,"pub enum Suggestions{Enabled(Vec<CodeSuggestion>),");
  const span=ctx.typeImport(scope,["rustc_span","Span"],true);
  const actual=binding(scope,"Span","struct");
  for(const owner of [s,messages])need(binding(owner,"Span","struct").owner===actual.owner,"incompatible label span");
  need(binding(s,"DiagCtxtHandle","struct").owner===binding(scope,"DiagCtxtHandle","struct").owner&&
    binding(s,"Level","enum").owner===binding(scope,"Level","enum").owner,"incompatible diagnostic arguments");
  const multi=multispan(ctx,messages,span);
  const imports=["use std::borrow::Cow;","use std::panic;","use std::path::PathBuf;","use tracing::debug;"];
  for(const text of imports)signature(s,text);
  const origin=ctx.typeImport(scope,["rustc_errors","DiagCtxtHandle"],true);
  for(const id of ["Level","ErrCode","Subdiag"])need(ctx.typeImport(scope,["rustc_errors",id],true)===origin,"diagnostic type origin");
  const style=ctx.typeImport(s,["Style"]),lint=ctx.typeImport(s,["IsLint"]);
  ctx.provide(s,"state_api",[
    'export type {DiagCtxtHandle,Level,ErrCode,Subdiag} from '+quote(origin)+';',
    'export type {IsLint} from '+quote(lint)+';',
    'export {Style} from '+quote(style)+';',
    'export type {Span} from '+quote(span)+';',
    'export {MultiSpan} from '+quote(multi)+';',
    'export {type Vec,type PathBuf,type Location as Loc,type DiagMessage,type DiagArgMap,Default,Suggestions} from "@rc2ts/host";',
    'export type * as panic from "@rc2ts/host";',
    'export {type u32,type str,type Option,None,Some,Box} from "@rc2ts/compat";',
    'export {debug} from "@rc2ts/linked";',
    'export type Cow<R extends "static",T> = T;',
    'export type Into<T> = T;',''
  ].join("\n"));
  const source=[...imports,loc.source,inner.source,diag.row.join(" "),"impl<'a> Diag<'a> { pub",...make,
    ...funcs[0].row,forwarded,"}"].join(" ");
  const leaf=s.file.split("/").at(-1)!.slice(0,-3);
  const ts=[
    'import {Cow,panic,PathBuf,debug,Loc,DiagCtxtHandle,Level,DiagMessage,Style,Vec,Option,ErrCode,MultiSpan,Subdiag,Suggestions,DiagArgMap,IsLint,u32,str,None,Some,Box,Into,Default,Span} from "./'+leaf+'.state_api";',
    loc.ts,inner.ts,
    'export class Diag<$a> {',
    '    constructor(readonly dcx: DiagCtxtHandle<$a>, readonly diag: Option<Box<DiagInner>>) {}',
    '    static new<$a>(dcx: DiagCtxtHandle<$a>, level: Level, message: Into<DiagMessage>, at: Loc) {',
    '        return Diag.new_diagnostic(dcx, DiagInner.new(level, message, at));',
    '    }',
    '    static new_diagnostic<$a>(dcx: DiagCtxtHandle<$a>, diag: DiagInner) {',
    '        debug('+message+')?.();',
    '        return new Diag(dcx, Some(Box.new(diag)));',
    '    }',
    '    span_label(span: Span, label: Into<DiagMessage>) {',
    '        MultiSpan.push_span_label(this.diag!.span, span, label);',
    '        return this;',
    '    }',
    '    with_span_label(span: Span, label: Into<DiagMessage>) {',
    '        this.span_label(span, label);',
    '        return this;',
    '    }',
    '}',''
  ].join("\n");
  checkSimilarity(s.id+"::Diag",source,ts);
  return {origin,provider:ctx.provide(s,"state",ts)};
}

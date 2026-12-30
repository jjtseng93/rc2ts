import {groupEnd} from "./rust";
import {readDirective,type Directives} from "./use";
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

export function multispan(ctx:RecordIndex,s:RecordScope,span:string,key="labels"){
  const b=binding(s,"MultiSpan","struct"),d=record(s,b.name,{
    primary_spans:"Vec<Span>",span_labels:"Vec<(Span,DiagMessage)>",span_context:"Vec<Span>"
  });
  const make=api(b,"new"),push=api(b,"push_span_label"),from=api(b,"from_span"),context=api(b,"push_span_context");
  requireShape(context,"fn push_span_context(&mut self,span:Span){self.span_context.push(span);}",{});
  requireShape(from,"fn from_span(primary_span:Span)->MultiSpan{MultiSpan{primary_spans:vec![primary_span],span_labels:vec![],span_context:vec![]}}",{});
  const convert="impl From<Span> for MultiSpan{fn from(span:Span)->MultiSpan{MultiSpan::from_span(span)}}";
  signature(s,convert);
  const many=api(b,"from_spans");
  requireShape(many,"fn from_spans(mut vec:Vec<Span>)->MultiSpan{vec.sort_by_key(|span|span.lo_hi());MultiSpan{primary_spans:vec,span_labels:vec![],span_context:vec![]}}",{});
  const convertList="impl From<Vec<Span>> for MultiSpan{fn from(spans:Vec<Span>)->MultiSpan{MultiSpan::from_spans(spans)}}";
  signature(s,convertList);
  const positions=binding(s,"Span","struct").owner;
  need(positions.id==="rustc_span::span_encoding","span storage");
  signature(positions.parent?.(),"pub fn lo_hi(self)->(BytePos,BytePos){let data=self.data();(data.lo,data.hi)}");
  requireShape(make,"fn new()->MultiSpan{MultiSpan{primary_spans:vec![],span_labels:vec![],span_context:vec![]}}",{});
  requireShape(push,"fn push_span_label(&mut self,span:Span,label:impl Into<DiagMessage>){self.span_labels.push((span,label.into()));}",{});
  signature(s,"use rustc_span::Span;");
  const contexts=api(b,"span_context"),primary=api(b,"push_primary_span");
  requireShape(primary,"fn push_primary_span(&mut self,primary_span:Span){self.primary_spans.push(primary_span);}",{});
  requireShape(contexts,"fn span_context(&self)->&[Span]{&self.span_context}",{});
  const source=["use rustc_span::Span;",d.source,"impl MultiSpan { pub",...make,"pub",...from,"pub",...many,"pub",...primary,"pub",...push,"pub",...context,"pub",...contexts,"}",convert].join(" ");
  const ts=[
    'import {Span} from '+quote(span)+';',
    'import {Vec, DiagMessage, Into, Bounds} from "@rc2ts/host";',
    'export class MultiSpan {',
    ...d.ts.split("\n").slice(1,-1).map(field=>field.replace(":","!:").replace(/,$/,";")),
    '    private constructor() {}',
    '    static new(): MultiSpan {',
    '        return Object.assign(new MultiSpan, {primary_spans: [], span_labels: [], span_context: []});',
    '    }',
    '    static from_span(primary_span: Span): MultiSpan {',
    '        return Object.assign(new MultiSpan, {primary_spans: [primary_span], span_labels: [], span_context: []});',
    '    }',
    '    static from_spans(vec: Vec<Span & Bounds>): MultiSpan {',
    '        vec.sort((a,b) => a.lo - b.lo || a.hi - b.hi);',
    '        return Object.assign(new MultiSpan, {primary_spans: vec, span_labels: [], span_context: []});',
    '    }',
    '    public push_primary_span(primary_span: Span) { this.primary_spans.push(primary_span); }',
    '    public push_span_label(span: Span, label: Into<DiagMessage>) {',
    '        this.span_labels.push([span, label]);',
    '    }',
    '    public push_span_context(span: Span) {',
    '        this.span_context.push(span);',
    '    }',
    '    static span_context(self: MultiSpan): readonly Span[] { return self.span_context; }',
    '    static from(span: Span): MultiSpan { return MultiSpan.from_span(span); }',
    '}',
    ''
  ].join("\n");
  checkSimilarity(s.id+"::MultiSpan",source,ts);
  return ctx.provide(s,key,ts);
}

// The declarative macro duplicates the argument types and forwards each
// parameter in order. Verify both arms of its output before instantiation.
function forwarding(s:RecordScope,receiver:string,key:string,expected:string){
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
      requireShape(head,expected,{});
      const args=parts(head.slice(4,groupEnd(head,3)-1)).slice(1),names=args.map(x=>x[0]);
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
  const display=`impl fmt::Display for DiagLocation {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}:{}:{}", self.file, self.line, self.col)
    }
}`;
  signature(s,display);
  const impl=`export class DisplayForDiagLocation {
    static fmt(self: DiagLocation, f: fmt.Formatter): fmt.Result {
        return write(f, "{}:{}:{}", self.file, self.line, self.col)
    }
}`;
  checkSimilarity(s.id+"::Display for DiagLocation",display,impl);
  const source=[d.source,"impl DiagLocation { pub",...from,"pub",...caller,"}",display].join(" ");
  const ts=`export class DiagLocation {
    constructor(public file:Cow<"static",str>, public line:u32, public col:u32) {}
    static from_location(loc: panic.Location): DiagLocation {
        return new DiagLocation(loc.file(), loc.line(), loc.column());
    }
    static caller(at: Loc): DiagLocation { return DiagLocation.from_location(at); }
    to_string(){ return to_string(this, DisplayForDiagLocation); }
}
${impl}`;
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
  const diagnostic=extraOperations(s),suggestions=suggestionMethods(s);
  const forwarded=forwarding(s,"Diag","with_span_label",
    "pub fn span_label(&mut self,span:Span,label:impl Into<DiagMessage>)->&mut Self {self.span.push_span_label(span,label.into());self}");
  const context=forwarding(s,"Diag","with_span_context",
    "pub fn span_context(&mut self,span:Span)->&mut Self {self.span.push_span_context(span);self}");
  const child=record(s,"Subdiag",{level:"Sublevel",messages:"Vec<(DiagMessage,Style)>",span:"MultiSpan"});
  const sublevel=ctx.typeImport(s,["Sublevel"]);
  const {owner:messages}=binding(s,"MultiSpan","struct");
  signature(messages,"pub type DiagArgMap=FxIndexMap<DiagArgName,DiagArgValue>;");
  signature(binding(s,"Suggestions").owner,"pub enum Suggestions{Enabled(Vec<CodeSuggestion>),");
  const span=ctx.typeImport(scope,["rustc_span","Span"],true);
  const actual=binding(scope,"Span","struct");
  for(const owner of [s,messages])need(binding(owner,"Span","struct").owner===actual.owner,"incompatible label span");
  need(binding(s,"DiagCtxtHandle","struct").owner===binding(scope,"DiagCtxtHandle","struct").owner&&
    binding(s,"Level","enum").owner===binding(scope,"Level","enum").owner,"incompatible diagnostic arguments");
  const multi=multispan(ctx,messages,span);
  // Project the names used in this part from their original use groups.
  // Keep the constructor, type and argument conversion imports in Rust order.
  const groups=new Map([
    ["std::borrow",["Cow"]],["std",["panic"]],["std::path",["PathBuf"]],
    ["rustc_error_messages",["DiagArgMap","DiagArgName","IntoDiagArg"]],
    ["rustc_lint_defs",["Applicability"]],["rustc_span",["Span"]],["tracing",["debug"]],
    ["crate",["CodeSuggestion","DiagCtxtHandle","DiagMessage","ErrCode","Level","MultiSpan","Style","Sublevel","Substitution","SubstitutionPart","SuggestionStyle","Suggestions"]]
  ]);
  const imports:Row=[],bindings:Row=[];
  for(const row of s.source().uses){
    const d:Directives={uses:[],modules:[]};
    if(readDirective(row,0,d)!==row.length)continue;
    const path=d.uses[0]?.path.slice(0,-1).join("::"),requested=groups.get(path);
    if(!requested)continue;
    const names=d.uses.filter(u=>requested.includes(u.local)&&u.path.join("::")===path+"::"+u.local);
    if(!names.length)continue;
    need(names.length===requested.length,"missing import for "+path);
    groups.delete(path);
    const list=names.map(n=>n.local);
    bindings.push(...list);
    imports.push("use "+path+"::"+(list.length===1?list[0]:"{"+list.join(",")+"}")+";");
  }
  need(!groups.size,"incomplete diagnostic imports");
  const origin=ctx.typeImport(scope,["rustc_errors","DiagCtxtHandle"],true);
  for(const id of ["Level","ErrCode"])need(ctx.typeImport(scope,["rustc_errors",id],true)===origin,"diagnostic type origin");
  const style=ctx.typeImport(s,["Style"]),lint=ctx.typeImport(s,["IsLint"]);
  ctx.provide(s,"state_api",[
    'export type {DiagCtxtHandle,Level,ErrCode} from '+quote(origin)+';',
    'export type {IsLint} from '+quote(lint)+';',
    'export {Sublevel} from '+quote(sublevel)+';',
    'export {Style} from '+quote(style)+';',
    'export type {Span} from '+quote(span)+';',
    'export {MultiSpan};',
    'export {type Vec,type PathBuf,type Location as Loc,type DiagMessage,type DiagArgMap,Default} from "@rc2ts/host";',
    'export type * as panic from "@rc2ts/host";',
    // The same identity representation as compat, with the two wrappers
    // instantiated locally so a mixed build cannot widen DiagInner to
    // every other value that has passed through Some or Box.new.
    'export {type u32,type str,Option,None} from "@rc2ts/compat";',
    'export type Box<T> = T;',
    'export const Box = { new<T>(value: T): Box<T> { return value; } };',
    'export function Some<T extends {}>(value: T): import("@rc2ts/compat").Option<T> { return value; }',
    'export {debug} from "@rc2ts/linked";',
    'export type Cow<R extends "static",T> = T;',
    'import type {Span} from '+quote(span)+';',
    'import {MultiSpan} from '+quote(multi)+';',
    'export type Into<T> = T extends MultiSpan ? MultiSpan | Span : T;',
    'export function into(sp: Into<MultiSpan>): MultiSpan {',
    '    return typeof sp === "object" && sp !== null && "primary_spans" in sp ? sp : MultiSpan.from(sp);',
    '}',
    'import {type fmt,Ok} from "@rc2ts/compat";',
    'export type {fmt};',
    'export function to_string<T>(value:T,display:fmt.Display<T>){',
    '    const f = new LocationWriter();',
    '    const result = display.fmt(value, f);',
    '    if (!result.ok) throw result.error;',
    '    return f.value;',
    '}',
    'class LocationWriter {',
    '    readonly parts: string[] = [];',
    '    get value(){ return this.parts.join(""); }',
    '    write_str(value:string){ this.parts.push(value); return Ok(undefined); }',
    '}',
    'export function write(f:fmt.Formatter,pattern:string,file:string,line:number,col:number):fmt.Result {',
    '    if(pattern!=="{}:{}:{}") throw Error("unsupported location format");',
    '    for(const part of [file,":",String(line),":",String(col)]) {',
    '        const result = f.write_str(part);',
    '        if(!result.ok)return result;',
    '    }',
    '    return Ok(undefined);',
    '}',
    ...suggestions.types,
    'export type DiagArgName = string;',
    'export type IntoDiagArg = string | boolean;',''
  ].join("\n"));
  const source=[...imports,loc.source,child.source,inner.source,diag.row.join(" "),"impl<'a> Diag<'a> { pub",...make,
    ...funcs[0].row,forwarded,context,...suggestions.source,...diagnostic.source,"}"].join(" ");
  const leaf=s.file.split("/").at(-1)!.slice(0,-3);
  const ts=[
    'import {'+bindings.join(",")+',SuggestionSpan,MultipartSpan,Loc,Vec,Option,IsLint,u32,str,None,Some,Box,Into,Default,into,fmt,write,to_string} from "./'+leaf+'.state_api";',
    loc.ts,child.ts,inner.ts,
    'export class Diag<$a> {',
    '    constructor(readonly dcx: DiagCtxtHandle<$a>, public diag: Option<Box<DiagInner>>) {}',
    '    static new<$a>(dcx: DiagCtxtHandle<$a>, level: Level, message: Into<DiagMessage>, at: Loc) {',
    '        return Diag.new_diagnostic(dcx, DiagInner.new(level, message, at));',
    '    }',
    '    static new_diagnostic<$a>(dcx: DiagCtxtHandle<$a>, diag: DiagInner) {',
    '        debug('+message+')?.();',
    '        return new Diag(dcx, Some(Box.new(diag)));',
    '    }',
    '    span_label(span: Span, label: Into<DiagMessage>) {',
    '        this.diag!.span.push_span_label(span, label);',
    '        return this;',
    '    }',
    '    with_span_label(span: Span, label: Into<DiagMessage>) {',
    '        this.span_label(span, label);',
    '        return this;',
    '    }',
    '    span_context(span: Span) {',
    '        this.diag!.span.push_span_context(span);',
    '        return this;',
    '    }',
    '    with_span_context(span: Span) {',
    '        this.span_context(span);',
    '        return this;',
    '    }',
    ...suggestions.lines,
    ...diagnostic.lines,
    '}',
    ...diagnostic.free,
  ].join("\n");
  checkSimilarity(s.id+"::Diag",source,ts);
  return {origin,multi,provider:ctx.provide(s,"state",ts)};
}

// Shared mutable builder operations. Each forwarder is verified at the
// definition of with_fn!, including the argument order and return value.
function extraOperations(s:RecordScope){
  const source:Row=[],lines:Row=[];
  function forward(name:string,params:string,body:string,ts:string,operation:string){
    const expected="pub fn "+name+"(&mut self,"+params+")->&mut Self {"+body+" self}";
    source.push(forwarding(s,"Diag","with_"+name,expected));
    const fields=ts.split(", ").map(t=>t.split(":")[0]);
    lines.push("    "+name+"("+ts+") {","        "+operation+";","        return this;","    }",
      "    with_"+name+"("+ts+") {","        this."+name+"("+fields.join(", ")+");","        return this;","    }");
  }
  const cancel=api(binding(s,"Diag","struct"),"cancel");
  requireShape(cancel,"fn cancel(mut self){self.diag=None;drop(self);}",{});
  source.push("pub",...cancel);
  lines.push("    cancel() { this.diag = None; }");
  forward("primary_message","msg:impl Into<DiagMessage>","self.messages[0]=(msg.into(),Style::NoStyle);",
    "msg: Into<DiagMessage>", "if (!this.deref_mut().messages.length) throw RangeError();\n        this.deref_mut().messages.splice(0, 1, [msg, Style.NoStyle])");
  forward("span","sp:impl Into<MultiSpan>","self.span=sp.into();","sp: Into<MultiSpan>","this.diag!.span = into(sp)");
  forward("span_labels","spans:impl IntoIterator<Item=Span>,label:&str","for span in spans{self.span_label(span,label.to_string());}",
    "spans: Vec<Span>, label: str","for (const span of spans) this.span_label(span, label)");
  forward("code","code:ErrCode","self.code=Some(code);","code: ErrCode","this.diag!.code = Some(code)");
  forward("arg","name:impl Into<DiagArgName>,arg:impl IntoDiagArg,","self.deref_mut().arg(name,arg);",
    "name: Into<DiagArgName>, arg: IntoDiagArg","this.deref_mut().args.set(name, String(arg))");
  // For strings, symbols, bools and displayed UTF-8 paths both branches
  // of IntoDiagArg produce the same text. Keep all other inputs out.
  signature(s,`pub(crate) fn arg(&mut self,name:impl Into<DiagArgName>,arg:impl IntoDiagArg){
    let name=name.into();
    let value=if let Level::Warning(Some(crate::EmissionOverride::Expected{..}|crate::EmissionOverride::Allowed,))=self.level(){
      arg.full_string()
    }else{arg.into_diag_arg(&mut self.long_ty_path)};
    debug_assert!(!self.args.contains_key(&name)||self.args.get(&name)==Some(&value),"arg {} already exists",name);
    self.args.insert(name,value);
  }`);
  for(const level of ["Note","Help"]){
    forward(level.toLowerCase(),"msg:impl Into<DiagMessage>","self.sub(Sublevel::"+level+",msg,MultiSpan::new());",
      "msg: Into<DiagMessage>","this.sub(Sublevel."+level+", msg, MultiSpan.new())");
  }
  forward("span_note","sp:impl Into<MultiSpan>,msg:impl Into<DiagMessage>,",
    "self.sub(Sublevel::Note,msg,sp.into());","sp: Into<MultiSpan>, msg: Into<DiagMessage>",
    "this.sub(Sublevel.Note, msg, into(sp))");
  const sub=api(binding(s,"Diag","struct"),"sub");
  requireShape(sub,"fn sub(&mut self,level:Sublevel,message:impl Into<DiagMessage>,span:MultiSpan){self.deref_mut().sub(level,message,span);}",{});
  const inner=`pub(crate) fn sub(&mut self,level:Sublevel,message:impl Into<DiagMessage>,span:MultiSpan,){
    let sub=Subdiag{level,messages:vec![(message.into(),Style::NoStyle)],span};
    self.children.push(sub);
  }`;
  signature(s,inner);
  const deref="impl DerefMut for Diag<'_> {fn deref_mut(&mut self)->&mut DiagInner{self.diag.as_mut().unwrap()}}";
  signature(s,deref);
  source.push("pub",...sub,"}",deref,"impl DiagInner {",inner);
  lines.push("    sub(level: Sublevel, message: Into<DiagMessage>, span: MultiSpan) {",
    "        sub(this.deref_mut(), level, message, span);","    }",
    "    deref_mut(): DiagInner {","        return Option(this.diag).unwrap();","    }");
  const free=["function sub(self: DiagInner, level: Sublevel, message: Into<DiagMessage>, span: MultiSpan) {",
    "    let sub: Subdiag = { level, messages: [[message, Style.NoStyle]], span };",
    "    self.children.push(sub);","}",""];
  return {source,lines,free};
}

// A suggestion borrows the hygiene context of its span. In particular,
// compiler-generated code overlapping a derive site isn't user-editable.
function suggestionMethods(s:RecordScope){
  const source:Row=[],lines:Row=[];
  const root=binding(s,"CodeSuggestion","struct").owner;
  for(const id of ["SuggestionStyle","Substitution","SubstitutionPart","Suggestions"])
    need(binding(s,id).owner===root,"unverified suggestion input "+id);
  signature(root,"pub struct CodeSuggestion{pub substitutions:Vec<Substitution>,pub msg:DiagMessage,pub style:SuggestionStyle,pub applicability:Applicability,}");
  signature(root,"pub struct Substitution{pub parts:Vec<SubstitutionPart>,}");
  signature(root,"pub struct SubstitutionPart{pub span:Span,pub snippet:String,}");
  signature(root,"pub enum SuggestionStyle{HideCodeInline,HideCodeAlways,CompletelyHidden,ShowCode,ShowAlways,}");
  signature(binding(s,"Applicability").owner,"pub enum Applicability{MachineApplicable,MaybeIncorrect,HasPlaceholders,Unspecified,}");
  const span=binding(s,"Span").owner,lib=span.parent?.(),hygiene=binding(span,"SyntaxContext").owner;
  signature(span,"pub fn ctxt(self)->SyntaxContext");
  signature(hygiene,"pub fn outer_expn_data(self)->ExpnData");
  signature(hygiene,"pub call_site:Span,");
  for(const method of ["is_empty(self)","in_derive_expansion(self)","overlaps_or_adjacent(self,other:Span)"])
    signature(lib,"pub fn "+method+"->bool");
  const types=[
    'export type SuggestionSpan = Span & {',
    '    is_empty(): boolean;',
    '    ctxt(): { outer_expn_data(): { call_site: Span } };',
    '    in_derive_expansion(): boolean;',
    '    overlaps_or_adjacent(other: Span): boolean;',
    '};',
    'export type SubstitutionPart = { span: SuggestionSpan; snippet: string };',
    'export type Substitution = { parts: SubstitutionPart[] };',
    'export type Applicability = "MachineApplicable" | "MaybeIncorrect" | "HasPlaceholders" | "Unspecified";',
    'export type SuggestionStyle = "HideCodeInline" | "HideCodeAlways" | "CompletelyHidden" | "ShowCode" | "ShowAlways";',
    'export const SuggestionStyle = { ShowAlways: "ShowAlways" } as const;',
    'export type CodeSuggestion = {',
    '    substitutions: Substitution[]; msg: import("@rc2ts/host").DiagMessage;',
    '    style: SuggestionStyle; applicability: Applicability;',
    '};',
    'export type Suggestions = import("@rc2ts/host").Suggestions<CodeSuggestion>;',
    'import { Suggestions as HostSuggestions } from "@rc2ts/host";',
    'export const Suggestions = HostSuggestions;'
  ];
  const push=`fn push_suggestion(&mut self,suggestion:CodeSuggestion){
    for subst in &suggestion.substitutions{
      for part in &subst.parts{
        let span=part.span;
        let call_site=span.ctxt().outer_expn_data().call_site;
        if span.in_derive_expansion()&&span.overlaps_or_adjacent(call_site){return;}
      }
    }
    if let Suggestions::Enabled(suggestions)=&mut self.suggestions{suggestions.push(suggestion);}
  }`;
  signature(s,push);source.push(push);
  lines.push(`    private push_suggestion(suggestion: CodeSuggestion) {
        for (const subst of suggestion.substitutions) {
            for (const part of subst.parts) {
                let span = part.span;
                let call_site = span.ctxt().outer_expn_data().call_site;
                if (span.in_derive_expansion() && span.overlaps_or_adjacent(call_site)) return;
            }
        }
        let suggestions = this.deref_mut().suggestions;
        if (suggestions.tag === "Enabled") suggestions.data.push(suggestion);
    }`);
  const args="sp:Span,msg:impl Into<DiagMessage>,suggestion:impl ToString,applicability:Applicability,";
  const params="sp: SuggestionSpan, msg: Into<DiagMessage>, suggestion: string, applicability: Applicability";
  for(const style of [true,false]){
    const name=style?"span_suggestion_with_style":"span_suggestion_verbose";
    const extra=style?", style: SuggestionStyle":"";
    const body=style?`debug_assert!(!(sp.is_empty()&&suggestion.to_string().is_empty()),"Span must not be empty and have no suggestion");
      self.push_suggestion(CodeSuggestion{
        substitutions:vec![Substitution{parts:vec![SubstitutionPart{snippet:suggestion.to_string(),span:sp}],}],
        msg:msg.into(),style,applicability,
      });`:"self.span_suggestion_with_style(sp,msg,suggestion,applicability,SuggestionStyle::ShowAlways,);";
    source.push(forwarding(s,"Diag","with_"+name,"pub fn "+name+"(&mut self,"+args+(style?"style:SuggestionStyle,":"")+")->&mut Self{"+body+"self}"));
    lines.push("    "+name+"("+params+extra+") {");
    if(style)lines.push(`        if (sp.is_empty() && !suggestion.length) throw Error("Span must not be empty and have no suggestion");
        this.push_suggestion({
            substitutions: [{ parts: [{ snippet: suggestion.toString(), span: sp }] }],
            msg, style, applicability,
        });`);
    else lines.push("        this.span_suggestion_with_style(sp, msg, suggestion, applicability, SuggestionStyle.ShowAlways);");
    lines.push("        return this;","    }","    with_"+name+"("+params+extra+") {",
      "        this."+name+"(sp, msg, suggestion, applicability"+(style?", style":"")+");","        return this;","    }");
  }
  const alternatives=`pub fn span_suggestions_with_style(
    &mut self,sp:Span,msg:impl Into<DiagMessage>,suggestions:impl IntoIterator<Item=String>,
    applicability:Applicability,style:SuggestionStyle,
  )->&mut Self{
    let substitutions=suggestions.into_iter().map(|snippet|{
      debug_assert!(!(sp.is_empty()&&snippet.is_empty()),"Span \`{sp:?}\` must not be empty and have no suggestion");
      Substitution{parts:vec![SubstitutionPart{snippet,span:sp}]}
    }).collect();
    self.push_suggestion(CodeSuggestion{substitutions,msg:msg.into(),style,applicability,});
    self
  }`;
  signature(s,alternatives);source.push(alternatives);
  lines.push(`    span_suggestions_with_style(sp: SuggestionSpan, msg: Into<DiagMessage>, suggestions: string[], applicability: Applicability, style: SuggestionStyle) {
        let substitutions: CodeSuggestion["substitutions"] = [];
        for (const snippet of suggestions) {
            if (sp.is_empty() && !snippet.length) throw Error("Span must not be empty and have no suggestion");
            substitutions.push({ parts: [{ snippet, span: sp }] });
        }
        this.push_suggestion({ substitutions, msg, style, applicability });
        return this;
    }`);
  for(const method of ["lo(self)->BytePos","hi(self)->BytePos","overlaps(self,other:Span)->bool"])
    signature(lib,"pub fn "+method);
  types.push('export type MultipartSpan = SuggestionSpan & { lo(): number; hi(): number; overlaps(other: Span): boolean };');
  const multipart=forwarding(s,"Diag","with_multipart_suggestion",`pub fn multipart_suggestion(
    &mut self,msg:impl Into<DiagMessage>,suggestion:Vec<(Span,String)>,applicability:Applicability,
  )->&mut Self{self.multipart_suggestion_with_style(msg,suggestion,applicability,SuggestionStyle::ShowAlways,)}`);
  const styled=`pub fn multipart_suggestion_with_style(&mut self,msg:impl Into<DiagMessage>,mut suggestion:Vec<(Span,String)>,
    applicability:Applicability,style:SuggestionStyle,)->&mut Self{
    let mut seen=crate::FxHashSet::default();
    suggestion.retain(|(span,msg)|seen.insert((span.lo(),span.hi(),msg.clone())));
    let parts=suggestion.into_iter().map(|(span,snippet)|SubstitutionPart{snippet,span}).collect::<Vec<_>>();
    assert!(!parts.is_empty());
    debug_assert_eq!(parts.iter().find(|part|part.span.is_empty()&&part.snippet.is_empty()),None,"Span must not be empty and have no suggestion",);
    debug_assert_eq!(parts.array_windows().find(|[a,b]|a.span.overlaps(b.span)),None,"suggestion must not have overlapping parts",);
    self.push_suggestion(CodeSuggestion{substitutions:vec![Substitution{parts}],msg:msg.into(),style,applicability,});
    self
  }`;
  signature(s,styled);
  source.push(multipart,styled);
  const parameters="msg: Into<DiagMessage>, suggestion: {span: MultipartSpan; snippet: string}[], applicability: Applicability";
  lines.push(`    multipart_suggestion(${parameters}) {
        return this.multipart_suggestion_with_style(msg, suggestion, applicability, SuggestionStyle.ShowAlways);
    }
    with_multipart_suggestion(${parameters}) {
        this.multipart_suggestion(msg, suggestion, applicability);
        return this;
    }
    multipart_suggestion_with_style(${parameters}, style: SuggestionStyle) {
        let seen = new Set<string>();
        let parts: {span: MultipartSpan; snippet: string}[] = [];
        for (const {span, snippet} of suggestion) {
            const key = span.lo() + ":" + span.hi() + ":" + snippet;
            if (seen.has(key)) continue;
            seen.add(key);
            parts.push({ snippet, span });
        }
        if (!parts.length) throw Error("empty suggestion");
        for (const part of parts) if (part.span.is_empty() && !part.snippet.length)
            throw Error("Span must not be empty and have no suggestion");
        for (let i=1; i<parts.length; i++) if (parts[i-1].span.overlaps(parts[i].span))
            throw Error("suggestion must not have overlapping parts");
        this.push_suggestion({
            substitutions: [{ parts }],
            msg, style, applicability,
        });
        return this;
    }`);
  return {source,lines,types};
}

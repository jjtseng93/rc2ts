import {NoMainErr} from "../output/rustc_passes/src/diagnostics";
import {type DiagCtxtHandle,type Level,DUMMY_SP,E0601} from "../output/rustc_passes/src/diagnostics.imports";
import {type Span,type DiagMessage,Sublevel,MultiSpan} from "../output/rustc_errors/src/diagnostic.state_api";
import {Location} from "../src/host-api";

type Input=ConstructorParameters<typeof NoMainErr>;
const at=Location.caller("路徑🦀.rs",9,17);
const dcx={} as DiagCtxtHandle<unknown>,level={} as Level;
const a={} as Span,b={} as Span,end={} as Span;
class FileSpan{
  shrink_to_hi(){return end;}
}
class SourceName{
  display(){return "目錄/範例🌈.rs";}
}
class Definition{
  constructor(readonly span:Span,readonly callable:boolean){}
  opt_fn_def_id(){return this.callable?{}:null;}
}
function text(message:DiagMessage){
  if(typeof message==="string")throw Error("expected an inline message");
  return message.inline;
}
function build(named:boolean,empty:boolean,spans:Span[],main:Definition|null,teach:boolean){
  const input=new NoMainErr(new FileSpan() as Input[0],"範例🦀",named,new SourceName() as Input[3],empty,
    spans,main as Input[6],teach);
  const result=input.into_diag(dcx,level,at);
  const d=result.diag!;
  if(d.code!==E0601||Number(d.code)!==601||result.dcx!==dcx||d.level!==level)throw Error("code or context");
  if(d.emitted_at.file!=="路徑🦀.rs"||d.emitted_at.line!==9||d.emitted_at.col!==17)throw Error("location");
  if(d.args.get("crate_name")!=="範例🦀"||d.args.get("filename")!=="目錄/範例🌈.rs"||
    d.args.get("has_filename")!==String(named))throw Error("arguments");
  if(!text(d.messages[0][0]).includes("{$crate_name}"))throw Error("primary message");
  return result;
}
const missing=build(false,true,[],null,false).diag!;
const marker:unknown=missing.span.primary_spans[0];
if(typeof marker!=="bigint"||marker!==DUMMY_SP||missing.span.span_labels.length||missing.children.length!==1||
  !text(missing.children[0].messages[0][0]).includes("at the crate level"))throw Error("empty file");
const named=build(true,false,[],new Definition(b,true),false).diag!;
if(named.children.length||named.span.primary_spans[0]!==end||named.span.span_labels.length!==1||
  named.span.span_labels[0][0]!==end||!text(named.span.span_labels[0][1]).includes("{$filename}"))throw Error("file label");
const nested=build(true,false,[a,b],new Definition(a,false),true);
const {children,span}=nested.diag!;
if(children.length!==5||children[0].span.primary_spans[0]!==a||children[1].span.primary_spans[0]!==b||
   children[2].level!==Sublevel.Note||children[3].level!==Sublevel.Help||
   !text(children[4].messages[0][0]).includes("Rust Book"))throw Error("children");
if(span.span_labels.length!==2||span.span_labels[1][0]!==a||
   !text(span.span_labels[0][1]).includes("{$has_filename ->")||
   !text(span.span_labels[1][1]).includes("non-function"))throw Error("labels");
const spans=MultiSpan.from_span(a);
const next=nested.with_code(E0601).with_arg("key",false).with_span_note(spans,"🦀").with_note("一").with_help("二");
if(next!==nested||children[5].span!==spans||children[6].level!==Sublevel.Note||
   children[7].level!==Sublevel.Help||next.diag!.args.get("key")!=="false")throw Error("chaining");

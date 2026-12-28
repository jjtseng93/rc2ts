import { Mode,gate_diagnostic_attr,parse_list,parse_directive_items,merge_directives } from "../output/rustc_attr_parsing/src/attributes/diagnostic/mod.directives";
import {type ArgParser,type Ident,type MetaItemOrLitParser,type MetaItemParser,MetaItemListParser,NameValueParser,type Span,Slot} from "../output/rustc_attr_parsing/src/attributes/diagnostic/mod.arguments";
import type {Directive} from "../output/rustc_attr_ir/src/diagnostic.Directive.records";
import type {FinalizeContext} from "../output/rustc_attr_parsing/src/attributes/diagnostic/on_unknown.imports";
import {OnUnknownParser} from "../output/rustc_attr_parsing/src/attributes/diagnostic/on_unknown";
import {OnConstParser} from "../output/rustc_attr_parsing/src/attributes/diagnostic/on_const";
import {OnMoveParser} from "../output/rustc_attr_parsing/src/attributes/diagnostic/on_move";
import {OnUnmatchedArgsParser} from "../output/rustc_attr_parsing/src/attributes/diagnostic/on_unmatched_args";
import {OnTypeErrorParser} from "../output/rustc_attr_parsing/src/attributes/diagnostic/on_type_error";
import type {FinalizeContext as CheckContext} from "../output/rustc_attr_parsing/src/attributes/diagnostic/on_type_error.imports";
import {OnUnimplementedParser} from "../output/rustc_attr_parsing/src/attributes/diagnostic/on_unimplemented";
import {OpaqueParser} from "../output/rustc_attr_parsing/src/attributes/diagnostic/opaque";
import type {AcceptContext as OpaqueContext} from "../output/rustc_attr_parsing/src/attributes/diagnostic/opaque.imports";

class SourceSpan {
    constructor(readonly start:number,readonly end:number,readonly snippet:string|null=null){}
    from_inner(r:{start:number;end:number}){
        return source(Number(this.start)+Number(r.start),Number(this.start)+Number(r.end));
    }
}
function source(lo:number,hi:number,text:string|null=null){
    return new SourceSpan(lo,hi,text) as SourceSpan & Span;
}
const span=source(10,2048),second=source(101,205);
class Path {
    span(){return span;}
    get_attribute_path(){return {span,to_string:()=>"path::name"};}
}
class NameValue extends NameValueParser {
    constructor(public text:string|null){super();}
    value_as_ident():Ident|null{
        const v=this.text;
        return v===null?null:{name:v,span:source(20,1024,'"'+v+'"')};
    }
    args_span(){return span;}
}
class Cursor {
    private at=0;
    constructor(private list:MetaItemOrLitParser[]){}
    next(){return this.at < this.list.length?this.list[this.at++]:null;}
}
class List extends MetaItemListParser{
    span=span;
    constructor(public items:MetaItemOrLitParser[]){super();}
    len(){return this.items.length;}
    mixed(){return new Cursor(this.items);}
    as_single(){return this.items.length===1?this.items[0]:null;}
}
let ignored=0;
class Args<K extends "List"|"NoArgs"|"NameValue",V extends List|NameValue|null> {
    constructor(public tag:K,public v0:V){}
    ignore_args(){ignored++;}
    as_list(){return this.v0 instanceof List?this.v0:null;}
    as_name_value(){return this.v0 instanceof NameValue?this.v0:null;}
}
function none(){return new Args("NoArgs",null);}
function list(...items:MetaItemOrLitParser[]){return new Args("List",new List(items));}
function kv(input:string|null){return new Args("NameValue",new NameValue(input));}
class Item implements MetaItemOrLitParser,MetaItemParser{
    constructor(readonly key:string,readonly data:ArgParser=none()){}
    span(){return span;}
    path(){return new Path();}
    meta_item(){return this.key==="literal"?null:this;}
    ident(){return this.key==="path"?null:{name:this.key,span};}
    args(){return this.data;}
}
const events:string[]=[];
let enabled=false;
const session:Pick<OpaqueContext,"warn_unused_duplicate"|"attr_span"|"attr_path"|"ast_target"|"sess"|"emit_lint"|"features_option">={
    attr_span:span,
    warn_unused_duplicate(used,unused,path,future){
        if(used!==span||unused!==second||future)throw Error("duplicate spans or level changed");
        console.log("duplicate",path);
    },
    attr_path:{span,to_string:()=>"註解::🥺"},
    ast_target:{tag:"Struct",generics:{span,params:[{kind:"Type",ident:{name:"T",span}}]}},
    sess:{is_nightly_build:()=>true,source_map:()=>({span_to_snippet:(s:Span)=>({ok:()=>s instanceof SourceSpan?s.snippet:null})})},
    emit_lint(lint,event,where){
        events.push(event.kind+" "+event.diag);
        if(event.kind==="FormatWarning::UnknownOnMoveParam"&&where instanceof SourceSpan){
            console.log("placeholder",where.start,where.end);
        }
    },
    features_option(){return enabled?null:{diagnostic_on_move:()=>true,diagnostic_on_const:()=>true,diagnostic_on_unknown:()=>false,diagnostic_on_unmatched_args:()=>false,diagnostic_on_type_error:()=>true,diagnostic_opaque:()=>false}}
};
const cx=session as OpaqueContext;
const message=new Item("message",kv("🐮{x} {this:resolved} {T} {0} {unresolved} {expected}"));
const note=new Item("note",kv("朋友 🥺"));
const label=new Item("label",kv("bad {"));
const filtered=new Item("on",list(new Item("all",list(new Item("direct"),new Item("Self",kv("{integer}{T} {5}{}")),new Item("not",list(new Item("crate_local"))))),note));
const items=list(message,note,note,label,message,filtered,new Item("on",list(new Item("bad"),note)),new Item("on",list()),new Item("path"),new Item("literal"),new Item("ignored"),new Item("note",kv(null)));
console.log(gate_diagnostic_attr(cx,items,"diagnostic_on_unknown"),gate_diagnostic_attr(cx,items,"diagnostic_on_move"),ignored);
for(const mode of [Mode.DiagnosticOnMove,Mode.DiagnosticOnUnmatchedArgs,Mode.RustcOnUnimplemented,Mode.DiagnosticOnUnknown,Mode.DiagnosticOnTypeError]){
    let slot=new Slot<[Span,Directive]>();
    for(const args of [none(),kv("abc"),list(),items,items]){
        let l=parse_list(cx,args,mode);
        if(!(l instanceof MetaItemListParser))continue;
        const d=parse_directive_items(cx,mode,l.mixed(),true);
        if(d)merge_directives(cx,slot,[span,d]);
    }
    console.log(slot.value?.[1].notes.as_slice().length, slot.value?.[1].message?.[1].input,slot.value?.[1].filters.as_slice().length);
    for (const event of events) console.log(event);
    events.length=0;
}

const done={} as FinalizeContext;
const unknown=new OnUnknownParser(),unmatched=new OnUnmatchedArgsParser();
unknown.ATTRIBUTES[0][3](unknown,cx,items);
unmatched.ATTRIBUTES[0][3](unmatched,cx,items);
if(unknown.finalize(done)!==null||unmatched.finalize(done)!==null||ignored!==3)throw Error("feature gates");
enabled=true;
const constParser=new OnConstParser(),move=new OnMoveParser();
unknown.ATTRIBUTES[0][3](unknown,cx,items);
unknown.ATTRIBUTES[0][3](unknown,cx,items);
const unknownResult=unknown.finalize(done);
if(!unknownResult||typeof unknownResult==="number"||unknownResult.tag!==73)throw Error("on_unknown");
console.log("on_unknown",unknownResult.tag,unknownResult.v0.directive?.notes.as_slice().length);
unmatched.ATTRIBUTES[0][3](unmatched,cx,items);
unmatched.ATTRIBUTES[0][3](unmatched,cx,items);
const unmatchedResult=unmatched.finalize(done);
if(!unmatchedResult||typeof unmatchedResult==="number"||unmatchedResult.tag!==74)throw Error("on_unmatched_args");
console.log("on_unmatched_args",unmatchedResult.tag,unmatchedResult.v0.directive?.notes.as_slice().length);
move.ATTRIBUTES[0][3](move,cx,items);
move.ATTRIBUTES[0][3](move,cx,items);
const moveResult=move.finalize(done);
if(!moveResult||typeof moveResult==="number"||moveResult.tag!==70)throw Error("on_move");
console.log("on_move",moveResult.tag,moveResult.v0.directive?.notes.as_slice().length);
constParser.ATTRIBUTES[0][3](constParser,cx,items);
constParser.ATTRIBUTES[0][3](constParser,cx,items);
const constParserResult=constParser.finalize(done);
if(!constParserResult||typeof constParserResult==="number"||constParserResult.tag!==69)throw Error("on_const");
console.log("on_const",constParserResult.tag,constParserResult.v0.directive?.notes.as_slice().length);

const check:Pick<CheckContext,"ast_target"|"emit_lint">={
    ast_target:{tag:"Enum",generics:{span,params:[
        {kind:"Lifetime",ident:{name:"a",span}},
        {kind:"Type",ident:{name:"T",span}},
        {kind:"Const",ident:{name:"N",span}}
    ]}},
    emit_lint(lint,event,where){
        if(where!==span)throw Error("wrong generic span");
        console.log("arity",event.kind,event.payload.count,event.diag);
    }
};
const typeError=new OnTypeErrorParser();
typeError.ATTRIBUTES[0][3](typeError,cx,list(note));
const typeResult=typeError.finalize(check as CheckContext);
if(!typeResult||typeof typeResult==="number"||typeResult.tag!==71||typeResult.v0.span!==span)throw Error("on_type_error");
const legacy=new OnUnimplementedParser();
legacy.ATTRIBUTES[0][3](legacy,cx,list(note));
legacy.ATTRIBUTES[1][3](legacy,cx,list(filtered));
const legacyResult=legacy.finalize(done);
if(!legacyResult||typeof legacyResult==="number"||legacyResult.tag!==72)throw Error("on_unimplemented");
console.log("merged",legacyResult.v0.directive?.is_rustc_attr,legacyResult.v0.directive?.filters.as_slice().length);

const op=new OpaqueParser();
enabled=false;
const before=ignored;
op.ATTRIBUTES[0][3](op,cx,items);
if(ignored!==before+1||op.finalize(done)!==null)throw Error("disabled gate changed parser state");
enabled=true;
op.ATTRIBUTES[0][3](op,cx,none());
session.attr_span=second;
enabled=false;
op.ATTRIBUTES[1][3](op,cx,items);
console.log("flag",op.finalize(done),events.at(-1));

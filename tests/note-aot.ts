import {FrameNote,IntoDiagArgForInternKind as kind} from "../output/rustc_const_eval/src/diagnostics";
import {Diag,type Span,Mutability} from "../output/rustc_const_eval/src/diagnostics.imports";
import type {DiagCtxtHandle,Level} from "../output/rustc_errors/src/diagnostic.state_api";
import {Location} from "../src/host-api";

export function run(){
    const span={lo:4,hi:9} as Span,other={lo:10,hi:17} as Span,zero={lo:0,hi:0} as Span;
    const diag=Diag.new({} as DiagCtxtHandle,{} as Level,"💬",Location.caller("測試.rs",5,10));
    const note:FrameNote={span,span_context:[other,zero],times:3,where_:"instance",instance:"模組::🐦",has_label:true};
    FrameNote.add_to_diag(note,diag);
    FrameNote.add_to_diag({...note,times:0,where_:"closure",span:zero},diag);
    FrameNote.add_to_diag({...note,times:0,where_:"other",has_label:false},diag);
    const [first,second,third]=diag.diag!.children;
    if(first.messages[0][0]!=="[... 3 additional calls inside `模組::🐦` ...]")throw Error(String(first.messages[0][0]));
    if(first.span.primary_spans[0]!==span||first.span.span_context[0]!==other||first.span.span_context[1]!==zero)throw Error("context");
    if(first.span.span_labels[0][0]!==span||second.span.span_labels.length||third.span.span_labels.length)throw Error("labels");
    if(second.messages[0][0]!=="inside closure"||third.messages[0][0]!=="inside ")throw Error(JSON.stringify([second.messages[0][0],third.messages[0][0]]));
    if(kind.full_string({tag:"Static",data:Mutability.Not})!=="static"||
        kind.full_string({tag:"Static",data:Mutability.Mut})!=="static_mut"||
        kind.full_string({tag:"Constant"})!=="const"||kind.full_string({tag:"Promoted"})!=="promoted")throw Error("kind");
    return first;
}
if(import.meta.main)run();

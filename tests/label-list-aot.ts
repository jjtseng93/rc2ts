import {AsmClobberNoReg,EnvNotDefinedWithUserMessage,FormatUnusedArg} from "../output/rustc_builtin_macros/src/diagnostics";
import {type DiagCtxtHandle,type Level,type Span} from "../output/rustc_builtin_macros/src/diagnostics.imports";
import {Location} from "../src/host-api";
const dcx={} as DiagCtxtHandle,level={} as Level,at=Location.caller("巨集🦀.rs",2,7);
export function run(){
    const a={lo:5,hi:7} as Span,b={lo:3,hi:8} as Span,c={lo:3,hi:4} as Span,d={lo:3,hi:8} as Span;
    const env=EnvNotDefinedWithUserMessage.into_diag({span:a,msg_from_user:"自訂🐦"},dcx,level,at);
    if(env.diag!.messages[0][0]!=="自訂🐦"||env.diag!.span.primary_spans[0]!==a)throw Error("user message");
    FormatUnusedArg.add_to_diag({span:b,named:true,macro_call:a},env);
    FormatUnusedArg.add_to_diag({span:c,named:false,macro_call:a},env);
    const labels=env.diag!.span.span_labels;
    if(labels.length!==2||labels[0][1]!=="named argument never used"||labels[1][1]!=="argument never used")throw Error(JSON.stringify(labels));
    const spans=[a,b,c,d],clobbers=[b,a];
    const asm=AsmClobberNoReg.into_diag({spans,clobbers},dcx,level,at);
    const p=asm.diag!.span.primary_spans,x=asm.diag!.span.span_labels;
    if(p.length!==4||p[0]!==c||p[1]!==b||p[2]!==d||p[3]!==a)throw Error("stable positions");
    if(x.length!==6||x[0][0]!==b||x[1][0]!==a||x[1][1]!=="clobber_abi"||x[2][0]!==a||
        x[2][1]!=="generic outputs"||x[5][0]!==d||spans[0]!==a||clobbers[1]!==a)throw Error("labels");
    const empty=AsmClobberNoReg.into_diag({spans:[],clobbers:[]},dcx,level,at);
    if(empty.diag!.span.primary_spans.length||empty.diag!.span.span_labels.length)throw Error("empty");
    return env;
}
if(import.meta.main)run();

import {LlvmError as E,WithLlvmError,ParseTargetMachineConfig} from "../output/rustc_codegen_llvm/src/diagnostics";
import {LlvmError as Target} from "../output/rustc_codegen_llvm/src/back/owned_target_machine.ffi";
import {LlvmError as MC} from "../output/rustc_codegen_llvm/src/back/owned_mc_subtarget_info.ffi";
import {Diag,type DiagCtxtHandle,type Level,SmallCStr,format_diag_message as format} from "../output/rustc_codegen_llvm/src/diagnostics.imports";
import {Location,MessageError,BytePath} from "../src/host-api";
import {ffi,Str} from "../src/c-bytes";
const dcx={} as DiagCtxtHandle,level={} as Level,at=Location.caller("檔案🐂.rs",11,2);
export function verify(){
    const triple=SmallCStr.new(new Str("架構🐦"));
    const path=BytePath.from(new Uint8Array([65,255,66]));
    const cases:E<unknown>[]=[
        E.WriteOutput({path}),
        Target.CreateTargetMachine({triple}),MC.CreateMCSubtargetInfo({triple}),
        E.RunLlvmPasses,E.WriteIr({path}),E.PrepareThinLtoContext,
        E.LoadBitcode({name:ffi.CString.new("🦩").unwrap()}),
        E.WriteThinLtoKey({err:new MessageError("權限不足")}),
        E.PrepareThinLtoModule,E.ParseBitcode,
    ];
    const messages:string[]=[];
    for(const e of cases){
        const out=new WithLlvmError(e,"詳細").into_diag(dcx,level,at);
        const inner=out.diag!;
        const formatted=format(inner.messages[0][0],inner.args);
        if(!formatted.endsWith(": 詳細")||inner.args.get("llvm_err")!=="詳細")throw Error(formatted);
        const parsed=new ParseTargetMachineConfig(e).into_diag(dcx,level,at);
        const nested=parsed.diag!;
        const text=format(nested.messages[0][0],nested.args);
        if(text!=="failed to parse target machine config to target machine: "+formatted.slice(0,-4))throw Error(text);
        if(nested.args.size!==1||nested.emitted_at.file!=="檔案🐂.rs"||parsed.dcx!==dcx||nested.level!==level)throw Error("wrapper context");
        out.cancel();
        if(out.diag!==null)throw Error("cancel");
        messages.push(formatted);
    }
    if(messages[0]!=="could not write output to A�B: 詳細"||!messages[1].includes("架構🐦")||!messages[2].includes("架構🐦")||
        !messages[6].includes("🦩")||!messages[7].includes("權限不足"))throw Error("encoding");
    return messages;
}
if(import.meta.main)verify();

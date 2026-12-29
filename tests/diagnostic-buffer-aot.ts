import {llvm,Mut,DiagnosticKind as Dk,DiagnosticSeverity,Twine,SMDiagnostic,type Value} from "../output/rustc_codegen_llvm/src/llvm/diagnostic.api";
import {Diagnostic,DiagnosticInfo,OptimizationDiagnosticKind as K,StackSize} from "../output/rustc_codegen_llvm/src/llvm/diagnostic";
import {RustString,LLVMRustStringWriteImpl as write} from "../output/rustc_llvm/src/lib";
import {Operand} from "./ffi-brands-aot";
import {PhantomData} from "../output/rustc_codegen_llvm/src/llvm/ffi/branded.imports";

type Info=DiagnosticInfo<"region">;
const encoder=new TextEncoder(),cookie=0xfedcba9876543210n;
function send(s:RustString,text:string,invalid:boolean){
    if(invalid){write(s,Uint8Array.of(255),1);return;}const bytes=TextEncoder.prototype.encode.call(encoder,text);
    write(s,bytes,bytes.length);
}

export class Calls extends llvm<"region">{
    readonly info:Info=new DiagnosticInfo<"region">(this);
    readonly value:Value<"region">={llval_raw:new Operand(),_invariant_ll:PhantomData};
    readonly twine=new Twine({});
    readonly source=new SMDiagnostic<"region">(this);
    readonly sinks:RustString[]=[];
    invalid="";
    haveSource=true;
    filename="名.rs";
    kind=Dk.InlineAsm;
    require(di:Info){
        if(di!==this.info)throw Error("wrong handle");
    }
    LLVMRustGetDiagInfoKind(di:Info){this.require(di);return this.kind;}
    LLVMGetDiagInfoSeverity(di:Info){this.require(di);return DiagnosticSeverity.Warning;}
    LLVMRustWriteTwineToString(tr:Twine,s:RustString){
        if(tr!==this.twine)throw Error("wrong twine");
        send(s,"指令🦀",this.invalid==="twine");
    }
    LLVMRustUnpackOptimizationDiagnostic(di:Info,name:RustString,fn:Mut<Value<"region">|null>,line:Mut<number>,column:Mut<number>,filename:RustString,message:RustString){
        this.require(di);
        this.sinks.push(name,filename,message);
        send(name,"迴圈🦀",this.invalid==="name");
        send(filename,this.filename,this.invalid==="filename");
        send(message,"訊息🙂",this.invalid==="message");
        if(this.invalid!=="value")fn.value=this.value;
        line.value=34;column.value=7;
    }
    LLVMRustUnpackSMDiagnostic(diag:SMDiagnostic<"region">,message:RustString,buffer:RustString,loc:Mut<number>,ranges:Uint32Array,count:Mut<number>){
        if(diag!==this.source||count.value!==4||ranges.length!==8)throw Error("invalid diagnostic request");
        send(message,"錯誤",this.invalid==="source");
        send(buffer,"x🦀中文",this.invalid==="buffer");
        loc.value=5;
        ranges[0]=1;ranges[1]=5;ranges[2]=5;ranges[3]=11;
        count.value=this.invalid==="count"?5:2;
        return this.haveSource;
    }
    LLVMRustUnpackInlineAsmDiagnostic(di:Info,out:Mut<bigint>,message:Mut<Twine|null>){
        this.require(di);
        out.value=cookie;
        if(this.invalid!=="null")message.value=this.twine;
    }
    LLVMRustGetSMDiagnostic(di:Info,out:Mut<bigint>){
        this.require(di);
        out.value=cookie;
        return this.source;
    }
    unpack(kind:Dk){this.kind=kind;return Diagnostic.unpack(this.info);}
}

export function run(){
    const calls=new Calls();
    const foreign=[Dk.OptimizationRemark,Dk.OptimizationRemarkMissed,Dk.OptimizationRemarkAnalysis,
        Dk.OptimizationRemarkAnalysisFPCommute,Dk.OptimizationRemarkAnalysisAliasing,Dk.OptimizationFailure,Dk.OptimizationRemarkOther];
    const expected=[K.OptimizationRemark,K.OptimizationMissed,K.OptimizationAnalysis,
        K.OptimizationAnalysisFPCommute,K.OptimizationAnalysisAliasing,K.OptimizationFailure,K.OptimizationRemarkOther];
    let result="";
    for(let i=0;i<foreign.length;i++){
        calls.invalid=i===2?"filename":"";
        calls.filename=i===1?"":"名.rs";
        const report=calls.unpack(foreign[i]);
        if(("StackSize" in report)||!("Optimization" in report))throw Error("optimization");
        const d=report.Optimization;
        if(d.kind!==expected[i]||d.function!==calls.value||d.line!==34||d.column!==7||
            d.filename!==(i===1||i===2?"<unknown file>":"名.rs"))throw Error("incorrect payload");
        if(!i)result=d.pass_name+" "+d.message;
    }
    const other=calls.unpack(Dk.Linker);
    if(("StackSize" in other)||!("Other" in other)||other.Other!==calls.info||calls.unpack(Dk.StackSize)!==StackSize)throw Error("other");
    for(let i=0;i<3;i++){
        calls.haveSource=i!==2;
        const report=calls.unpack(i===0?Dk.InlineAsm:Dk.SrcMgr);
        if(("StackSize" in report)||!("InlineAsm" in report))throw Error("assembly");
        const d=report.InlineAsm;
        if(d.cookie!==cookie||d.severity!==DiagnosticSeverity.Warning)throw Error("metadata");
        result+=" "+d.message;
        if(i===1){
            if(!d.source)throw Error("source");
            const buf=d.source[0],spans=d.source[1];
            result+=" "+buf;
            for(const span of spans)result+=" "+String(span.start)+".."+String(span.end);
        }else if(d.source!==null)throw Error("unexpected source");
    }
    return result;
}
if(import.meta.main)console.log(run());

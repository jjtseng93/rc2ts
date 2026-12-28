import {OwnedTargetMachine} from "../output/rustc_codegen_llvm/src/back/owned_target_machine";
import {OwnedMCSubtargetInfo} from "../output/rustc_codegen_llvm/src/back/owned_mc_subtarget_info";
import {llvm} from "../output/rustc_codegen_llvm/src/back/owned_target_machine.ffi";
import type {llvm as mc} from "../output/rustc_codegen_llvm/src/back/owned_mc_subtarget_info.ffi";
import {ffi,Strings} from "../src/std-c";

const decoder=new TextDecoder();
function decode(bytes:Uint8Array):string{return TextDecoder.prototype.decode.call(decoder,bytes);}
class Features {
  constructor(readonly names:string[]){}
  into_iter(){return new Strings(this.names);}
}
function c(text:string){return ffi.CString.new(text).unwrap().as_c_str();}
const triple=c("aarch64-unknown-linux-gnu"),cpu=c("generic"),features=c("+neon"),empty=c("");
function text(bytes:Uint8Array){
  if(bytes[bytes.length-1]!==0)throw Error("unterminated C string");
  return decode(bytes).slice(0,-1);
}

// Trace the external ABI boundary. No native library is required by the
// translator. Its caller supplies creation, inspection, and destruction.
export function exercise(fail:boolean){
  const log:string[]=[];
  const ptr={} as llvm.TargetMachine,info={} as mc.MCSubtargetInfo;
  const api:llvm={
    LLVMRustCreateTargetMachine(target,processor,flags,abi,model,reloc,opt,float,fn,data,unique,trap,single,verbose,
      stack,relax,array,split,obj,compression,tls,eh,threshold){
      log.push(text(target),text(processor),text(flags),text(abi),text(split),text(obj));
      if(model!==llvm.CodeModel.Small||reloc!==llvm.RelocModel.PIC||opt!==llvm.CodeGenOptLevel.Default||
         float!==llvm.FloatAbi.Hard||!fn||data||!unique||trap||!single||verbose||!stack||relax||!array||
         compression!==llvm.CompressionKind.Zstd||tls||!eh||threshold!==0xffff_ffff_ffff_fffen)throw Error("native arguments");
      return fail?null:ptr;
    },
    LLVMDisposeTargetMachine(tm){
      if(tm!==ptr)throw Error("wrong machine");
      log.push("dispose machine");
    },
  };
  const sub:mc={
    LLVMRustCreateMCSubtargetInfo(target,processor,flags){
      log.push(text(target),text(processor),text(flags));
      return fail?null:info;
    },
    LLVMRustMCSubtargetInfoCheckFeatures(value,bytes,length){
      if(value!==info||length!==bytes.byteLength)throw Error("feature input");
      const input=decode(bytes);
      log.push(input);
      return input==="+neon,+函式🦀,";
    },
    LLVMRustDisposeMCSubtargetInfo(value){
      if(value!==info)throw Error("wrong subtarget");
      log.push("dispose subtarget");
    },
  };
  const tm=OwnedTargetMachine.new(triple,cpu,features,empty,llvm.CodeModel.Small,llvm.RelocModel.PIC,
    llvm.CodeGenOptLevel.Default,llvm.FloatAbi.Hard,true,false,true,false,true,false,true,false,true,
    c("測試🦀.dwo"),c("程式.o"),llvm.CompressionKind.Zstd,false,true,0xffff_ffff_ffff_fffen,api);
  const mc=OwnedMCSubtargetInfo.new(triple,cpu,features,sub);
  if(!tm.ok&&!mc.ok){
    for(const e of [tm.error,mc.error]){
      if(!e.v0.triple.as_c_str().equals(triple))throw Error("lost diagnostic bytes");
      log.push("error "+e.tag);
    }
    return log;
  }
  if(!tm.ok||!mc.ok)throw Error("unexpected null");
  {
    using machine=tm.value;
    using target=mc.value;
    if(machine.raw()!==ptr)throw Error("wrong raw value");
    if(!target.has_features(new Features(["neon","函式🦀"])))throw Error("missing feature");
    if(target.has_features(new Features(["neon"])))throw Error("unexpected feature");
  }
  let rejected=0;
  try{tm.value.raw();}catch{rejected++;}
  try{tm.value[Symbol.dispose]();}catch{rejected++;}
  try{mc.value[Symbol.dispose]();}catch{rejected++;}
  if(rejected!==3)throw Error("use after release");
  return log;
}
if(import.meta.main){
  console.log(exercise(false).join("|"));
  console.log(exercise(true).join("|"));
}

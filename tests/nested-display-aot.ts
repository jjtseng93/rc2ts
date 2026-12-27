import {ArmCall,CanonAbi,InterruptKind,X86Call,display,is_rustic_abi} from "../output/rustc_abi/src/canon_abi";
import {ExternAbi} from "../output/rustc_abi/src/extern_abi.ExternAbi.as_str";
const out={write_str(text:string){console.log(text);return {ok:true as const,value:undefined};}};
function report(abi:CanonAbi){
  console.log(is_rustic_abi(abi));
  if(!display(abi,out).ok)throw Error("failed write");
}
report(CanonAbi.C);
report(CanonAbi.Rust);
report(CanonAbi.RustCold);
report(CanonAbi.RustPreserveNone);
report(CanonAbi.RustTail);
report(CanonAbi.Custom);
report(CanonAbi.Swift);
report(CanonAbi.GpuKernel);
for(const a of [ArmCall.Aapcs,ArmCall.CCmseNonSecureCall,ArmCall.CCmseNonSecureEntry])
  report(CanonAbi.Arm(a));
for(const k of [InterruptKind.Avr,InterruptKind.AvrNonBlocking,InterruptKind.Msp430,
  InterruptKind.RiscvMachine,InterruptKind.RiscvSupervisor,InterruptKind.X86])
  report(CanonAbi.Interrupt(k));
for(const x of [X86Call.Fastcall,X86Call.Stdcall,X86Call.SysV64,X86Call.Thiscall,X86Call.Vectorcall,X86Call.Win64])
  report(CanonAbi.X86(x));
console.log(ExternAbi.C({unwind:true}));

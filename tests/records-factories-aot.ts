import {target as watch} from "../output/rustc_target/src/spec/targets/armv7k_apple_watchos";
import {target as catalyst} from "../output/rustc_target/src/spec/targets/aarch64_apple_ios_macabi";
import {target as simulator} from "../output/rustc_target/src/spec/targets/aarch64_apple_visionos_sim";
import {target as mac} from "../output/rustc_target/src/spec/targets/x86_64h_apple_darwin";
import {target as ios} from "../output/rustc_target/src/spec/targets/i386_apple_ios";
import {Arch,Env,FloatAbi,FramePointer,RustcAbi,StackProbeType} from "../output/rustc_target/src/spec/mod.Target";

const a=watch(),b=catalyst(),c=simulator(),d=mac(),e=ios();
if(a.arch!==Arch.Arm||a.options.llvm_floatabi!==FloatAbi.Hard||a.options.stack_probes!==StackProbeType.None||
   b.arch!==Arch.AArch64||b.options.env!==Env.MacAbi||b.options.frame_pointer!==FramePointer.NonLeaf||
   c.options.env!==Env.Sim||c.options.cpu!=="apple-a12"||d.options.cpu!=="core-avx2"||
   e.options.rustc_abi!==RustcAbi.X86Sse2||
   !Bun.deepEquals(d.options.link_env_remove,["IPHONEOS_DEPLOYMENT_TARGET","TVOS_DEPLOYMENT_TARGET","XROS_DEPLOYMENT_TARGET"])||
   !Bun.deepEquals(b.options.link_env_remove,["MACOSX_DEPLOYMENT_TARGET"]))throw Error("record factory");
console.log(a.llvm_target,b.llvm_target,c.llvm_target,d.llvm_target,e.llvm_target);

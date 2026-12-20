import {target as arm} from "../output/rustc_target/src/spec/targets/aarch64_unknown_nto_qnx710_iosock";
import {target as x64} from "../output/rustc_target/src/spec/targets/x86_64_pc_nto_qnx710_iosock";
import {target as x86} from "../output/rustc_target/src/spec/targets/i686_pc_nto_qnx700";
import {Arch,Cc,LinkerFlavor,Lld} from "../output/rustc_target/src/spec/mod.Target";

const first=arm(),second=x64(),third=x86();
const flavor=LinkerFlavor.Gnu(Cc.Yes,Lld.No);
const a=first.options.pre_link_args.get(flavor);
const b=second.options.pre_link_args.get(flavor);
const c=third.options.pre_link_args.get(flavor);
const raw=Reflect.get(Bun.env,"QNX_TARGET");
const target=typeof raw==="string"?raw:"QNX_TARGET_not_set_please_source_qnxsdp-env.sh";
if(first.arch!==Arch.AArch64||second.arch!==Arch.X86_64||third.arch!==Arch.X86||
    !Bun.deepEquals(a,["-Vgcc_ntoaarch64le_cxx","-L"+target+"/aarch64le/io-sock/lib"])||
    !Bun.deepEquals(b,["-Vgcc_ntox86_64_cxx","-L"+target+"/x86_64/io-sock/lib"])||
    !Bun.deepEquals(c,["-Vgcc_ntox86_cxx"]))throw Error("enum match or runtime environment");
console.log(a,b,c);

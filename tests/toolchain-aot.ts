import {LinkerFlavor,LinkerFlavorCli,Cc,Lld,LldFlavor} from "../output/rustc_target/src/spec/index";
import {Features,PathBuf,type Session} from "../output/rustc_codegen_ssa/src/back/link.api";
import {get_toolchain_binary} from "../output/rustc_codegen_cranelift/src/toolchain";
import {linker_and_flavor} from "../output/rustc_codegen_ssa/src/back/link.toolchain";
export class Driver implements Session{
    target:Session["target"]={linker:null,linker_flavor:LinkerFlavor.Gnu(Cc.Yes,Lld.No)};
    opts:Session["opts"]={cg:{linker:null,linker_flavor:null,linker_features:{enabled:new Features(0),disabled:new Features(0)}}};
    dcx(){return this;}
    emit_fatal(message:string):never{throw Error(message);}
}
export function run(){
    const s=new Driver();
    const a=get_toolchain_binary(s,"ar");
    s.opts.cg.linker=PathBuf.from("/tmp/猫/arm-clang-18");
    const b=get_toolchain_binary(s,"ld");
    s.opts.cg.linker=null;
    s.opts.cg.linker_flavor=LinkerFlavorCli.Lld(LldFlavor.Ld);
    const c=linker_and_flavor(s)[0];
    return [a.text,b.text,c.text].join(" ");
}
if(import.meta.main)console.log(run());

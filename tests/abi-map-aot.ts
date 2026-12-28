import {AbiMap} from "../output/rustc_target/src/spec/abi_map";
import {ExternAbi as Abi} from "../output/rustc_target/src/spec/abi_map.api";
import {target as windows} from "../output/rustc_target/src/spec/targets/i686_pc_windows_msvc";
import {target as thumb} from "../output/rustc_target/src/spec/targets/thumbv8m_main_none_eabi";
import {target as apple} from "../output/rustc_target/src/spec/targets/aarch64_apple_darwin";
import {display} from "../output/rustc_abi/src/canon_abi";
class Text {
    write_str(s:string){console.log(s);return {ok:true as const,value:undefined}}
}
const w=AbiMap.from_target(windows()),a=AbiMap.from_target(thumb()),m=AbiMap.from_target(apple());
for(const t of [w,a,m]){
    for(const i of [Abi.System,Abi.Swift,Abi.EfiApi,Abi.Cdecl,Abi.CmseNonSecureEntry,Abi.RiscvInterruptS,Abi.X86Interrupt]){
        const x=t.canonize_abi(i,false);
        if(x.is_mapped())display(x.unwrap(),new Text());
        else console.log("invalid");
    }
}
import {ExternAbi} from "../output/rustc_abi/src/extern_abi.lookup";
const ordinals=Object.keys(Abi).filter(k=>Number.isNaN(Number(k)));
for(const v of ExternAbi.ALL_VARIANTS){
    const i=ordinals.indexOf(v.row[0]);
    console.log(w.canonize_abi(i,true).tag,a.canonize_abi(i,false).tag,m.canonize_abi(i,false).tag);
}

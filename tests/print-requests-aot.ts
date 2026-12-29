import {PrintKind as K,PrintCategory as C,PRINT_HELP,collect_print_requests} from "../output/rustc_session/src/config/print_request";
import {match_is_nightly_build,unstable_options_enabled} from "../output/rustc_session/src/config.nightly_options";
import {EarlyDiagCtxt,UnstableOptions} from "../src/host-print";
import {CodegenOptions} from "../src/session";

class Flags {
    constructor(readonly values:string[]) {}
    opt_strs(key:string){return key==="print"?this.values:["unstable-options"];}
    opt_str(name:string){return name==="crate-name"?"測試🦀":null;}
}
const dcx=new EarlyDiagCtxt();
const cg=new CodegenOptions();
cg.target_cpu="help";
cg.target_feature="help";
const flags=new Flags(["cfg","backend-has-mnemonic:跳躍🦀=資料.ll","check-cfg=-","target-list=測試"]);
const result=collect_print_requests(dcx,cg,new UnstableOptions(false,true),flags,C.ALL_VARIANTS);
const lines:string[]=[];
for(const r of result)lines.push(K.name(r.kind)+":"+(r.arg??"")+":"+r.out);
console.log(lines.join("|"));
console.log(PRINT_HELP.force().includes("target-list"),cg.target_cpu===null,cg.target_feature==="",
    unstable_options_enabled(flags),match_is_nightly_build(flags));
let count=0;
for(const kind of K.ALL_VARIANTS){
    K.fmt(kind,{write_str(text){if(K.from_str(text)===kind)count++;return {ok:true,value:undefined};}});
}
console.log(count);
for(const arg of ["lints","target-features","check-cfg"]){
    try{
        collect_print_requests(dcx,cg,new UnstableOptions(),new Flags([arg]),[C.Codegen]);
    }catch(error){
        console.log(String(error).includes("valid print requests"));
    }
}

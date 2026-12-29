import {main} from "../output/rustc_codegen_gcc/build_system/asm-tester/src/main";
import {PathBuf,type Compiletest} from "../src/host-compiletest";

// External provider for this probe only. Model a fixed deps directory in
// memory so the check never touches the user's rmeta files or toolchain.
const order:string[]=[];
const deps=new Set(["lib.rmeta","lib.rlib"]);
class Suite{
    mode="unset";
    src_base=PathBuf.from("");
    filters:string[]=[];
    llvm_filecheck:PathBuf|null=null;
    strict_headers=false;
    build_base=PathBuf.from("");
    target_rustcflags:string|null=null;
    link_deps(){
        order.push("link");
        this.target_rustcflags=(this.target_rustcflags??"")+" -L fixture/deps";
    }
    clean_rmeta(){
        order.push("clean");
        if(this.target_rustcflags?.includes("fixture/deps"))deps.delete("lib.rmeta");
    }
}
const provider:Compiletest<string>={
    Config:{default(){order.push("default");return new Suite();}},
    common:{Mode:{Assembly:"assembly"}},
    run_tests(config){
        order.push("run");
        if(deps.has("lib.rmeta")||!deps.has("lib.rlib"))throw Error("bad dependency state");
        if(config.filters.includes("fail"))throw Error("external runner failed");
        console.log([order.join(","),config.mode,config.src_base.text,config.filters.join("|"),config.llvm_filecheck?.text,
            config.strict_headers,config.build_base.text,config.target_rustcflags].join(";"));
    }
};
if(import.meta.main)main(provider);

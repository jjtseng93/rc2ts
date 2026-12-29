import {counter,weak_target} from "../output/rustc_codegen_gcc/tests/run/same_symbol_statics";
import {
    plain_function,plain_static,verbatim_function,verbatim_asm_alias,verbatim_static,
    verbatim_asm_static_alias,verbatim_naked_function,
} from "../output/rustc_codegen_gcc/tests/run/verbatim_symbol_names";
export function probe(){
    if(counter.v!==0)throw Error("main ran on import");
    if(verbatim_function!==verbatim_asm_alias||verbatim_static!==verbatim_asm_static_alias)throw Error("lost symbol identity");
    if(plain_static===weak_target)throw Error("folded distinct storage");
    verbatim_naked_function();
    return [plain_function(),verbatim_function(),verbatim_asm_alias(),plain_static.read(),weak_target.read(),verbatim_static.read()].join();
}
if(import.meta.main)console.log(probe());

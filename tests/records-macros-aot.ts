import {target as wasi} from "../output/rustc_target/src/spec/targets/wasm32_wasip3";
import {opts as linux} from "../output/rustc_target/src/spec/base/linux_wasm";
import {opts as l4re} from "../output/rustc_target/src/spec/base/l4re";
import {Cc,LinkerFlavor} from "../output/rustc_target/src/spec/mod.Target";

const direct=wasi().options.pre_link_args.get(LinkerFlavor.WasmLld(Cc.No));
const wrapped=linux().pre_link_args.get(LinkerFlavor.WasmLld(Cc.Yes));
const late=l4re().late_link_args.get(LinkerFlavor.Unix(Cc.Yes));
if(!Bun.deepEquals(direct,["-z","stack-size=1048576","--stack-first","--no-demangle",
    "--cooperative-threading","--export-if-defined=__wasm_task_hook"])||
    !Bun.deepEquals(wrapped,["-Wl,-z","-Wl,stack-size=1048576","-Wl,--stack-first",
      "-Wl,--allow-undefined","-Wl,--no-demangle"])||
    !Bun.deepEquals(late,["-Wl,-lc","-Wl,-lgcc_eh"]))throw Error("string macro expansion");
console.log(direct,wrapped,late);

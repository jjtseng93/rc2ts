import {target as bpf} from "../output/rustc_target/src/spec/targets/bpfel_unknown_none";
import {target as asan} from "../output/rustc_target/src/spec/targets/x86_64_unknown_linux_gnuasan";
import {target as hexagon} from "../output/rustc_target/src/spec/targets/hexagon_unknown_none_elf";
import {target as embedded} from "../output/rustc_target/src/spec/targets/thumbv7a_vex_v5";
import {target as sgx} from "../output/rustc_target/src/spec/targets/x86_64_fortanix_unknown_sgx";
import {opts as qtee} from "../output/rustc_target/src/spec/base/qtee";
import {Cc,Lld,LinkerFlavor,SanitizerSet} from "../output/rustc_target/src/spec/mod.Target";

const widths=bpf().options.per_cpu_atomic_widths;
if(!Bun.deepEquals(widths.get("v1"),[8n,0n]))throw Error("BPF atomic widths");
if(asan().options.default_sanitizers!==SanitizerSet.ADDRESS)throw Error("DerefMut");
const twin=qtee().pre_link_args.get(LinkerFlavor.Gnu(Cc.No,Lld.Yes));
if(!Bun.deepEquals(twin,["--fix-cortex-a53-843419","-lcmnlib","--export-dynamic","--allow-shlib-undefined"]))
  throw Error("independent vector clone");
console.log(twin,hexagon().data_layout,sgx().options.override_export_symbols);
console.log(embedded().options.link_script);

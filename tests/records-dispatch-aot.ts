import * as source from "../output/rustc_target/src/spec/targets/index";
import {target as gnu} from "../output/rustc_target/src/spec/targets/i586_unknown_linux_gnu";
import {target as musl} from "../output/rustc_target/src/spec/targets/i586_unknown_linux_musl";
import {target as qtee} from "../output/rustc_target/src/spec/targets/aarch64_unknown_qtee";
import {RustcAbi, Os} from "../output/rustc_target/src/spec";

const a=gnu(),b=musl(),c=qtee();
const parent=source["i686-unknown-linux-musl"].target();
if(a.options.cpu!=="pentium"||a.options.rustc_abi!==null||a.llvm_target!=="i586-unknown-linux-gnu"||
   a.metadata.tier!==2n||!a.metadata.description?.startsWith("32-bit Linux"))throw Error("i586 GNU");
if(b.options.cpu!=="pentium"||b.options.rustc_abi!==null||!b.options.crt_static_default||
   b.llvm_target!=="i586-unknown-linux-musl")throw Error("i586 musl");
if(parent.options.cpu!=="pentium4"||parent.options.rustc_abi!==RustcAbi.X86Sse2||
   parent.llvm_target!=="i686-unknown-linux-musl")throw Error("shared parent was changed");
if(c.options.os!==Os.Qtee||c.options.entry_name!=="tz_app_init"||c.metadata.tier!==3n||
   c.llvm_target!==source["aarch64-unknown-none"].target().llvm_target||!c.options.link_script)throw Error("QTEE");
await Bun.write(Bun.stdout,c.options.link_script);

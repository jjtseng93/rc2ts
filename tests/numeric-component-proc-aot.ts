import {current_version} from "../output/rustc_macros/src/current_version";
import {TokenStream,proc_macro} from "../src/compat";
console.log(current_version(new TokenStream()).source);
if(!proc_macro.tracked.dependencies.has("CFG_RELEASE"))throw Error("untracked input");

import {parse_native_libs} from "../output/rustc_session/src/config/native_libs";
import {EarlyDiagCtxt,UnstableOptions} from "../src/host-api";

const args=["static:+bundle,-whole-archive,+export-symbols=🌍:ABC","dylib:+as-needed,-verbatim=聯繫","framework:-as-needed=🦀","link-arg=pass","no-kind"];
const libs=parse_native_libs(new EarlyDiagCtxt(),new UnstableOptions(false,true),{is_nightly_build(){return true;}},{
  opt_strs(name:string){
    if(name!=="l")throw Error("wrong option");
    return args;
  },
});
for(const lib of libs)console.log(lib.name,lib.kind.value.tag,lib.verbatim,lib.kind.has_modifiers());
for(const lib of libs)if(lib.has_modifiers()!==(lib.verbatim!==null||lib.kind.has_modifiers()))throw Error("record modifier");

import {UnstableFeatures as Flags} from "../output/rustc_feature/src/lib.values-UnstableFeatures";
import {Err,Ok,VarError} from "../src/host-api";

for(const value of ["-1","1","crate","crate2","a,crate","-allow-unstable-compiler-flags= a , 🦀,b"]){
  console.log(JSON.stringify(Flags.from_environment_value("crate",Ok(value))));
}
console.log(JSON.stringify(Flags.from_environment_value(null,Err(VarError.NotPresent))));

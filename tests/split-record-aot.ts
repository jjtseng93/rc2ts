import {split_native_lib_value} from "../output/rustc_session/src/config/native_libs.split";

for(const arg of ["🦀","框架:修飾=函式:🍉","::==::","x=:"]){
  console.log(JSON.stringify(split_native_lib_value(arg)));
}

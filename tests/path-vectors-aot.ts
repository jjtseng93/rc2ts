import {get_rpath_linker_args} from "../output/rustc_codegen_ssa/src/back/rpath";
import {onTrace} from "../src/flow";

let seen=0;
const stop=onTrace(()=>{seen++;});
for(const darwin of [false,true]){
  const libs=["lib/🥝.so","alias/liba.so","lib/libb.so","missing/../🌳/libc.so","flat.so"];
  const args=await get_rpath_linker_args({libs,out_filename:"bin/主程式",is_like_darwin:darwin,linker_is_gnu:!darwin});
  console.log(JSON.stringify(args));
}
stop();
console.log(seen);

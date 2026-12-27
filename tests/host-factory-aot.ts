import {BackendConfig} from "../output/rustc_codegen_cranelift/src/config";
for(const opts of [[],["jit-mode"],["-import-instr-limit=3","jit-mode"],["--未知🦀"]]){
  const result=BackendConfig.from_opts(opts);
  if(result.ok)console.log(result.value.jit_mode,JSON.stringify(result.value.jit_args));
  else console.log(result.error);
}

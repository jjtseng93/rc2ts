import {Command} from "../output/rustc_codegen_ssa/src/back/command.args";
import {convert_link_args_to_cc_args} from "../output/rustc_codegen_ssa/src/back/linker.args";
for(const args of [[],[""],["🙂","a","🍎,🧪","","x"],["一","🦀","測試,"]]){
  const cmd=Command.new("🌏");
  convert_link_args_to_cc_args(cmd,args);
  console.log(JSON.stringify(cmd.get_args()));
}

import {get_bool} from "../output/rustc_codegen_cranelift/build_system/config";
try{
  console.log(get_bool("值🦀"),get_bool("empty"),get_bool("beta"),get_bool("\uFEFFbom"));
}catch(e){
  if(!String(e).includes("read_to_string"))throw e;
  console.log("read error");
}

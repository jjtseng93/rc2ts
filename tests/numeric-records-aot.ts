// Exercise parsing, lazy formatting and ordered tuple guards in one entry.
import {OSVersion,base,Arch,TargetEnv,deployment_target_env_var} from "../output/rustc_target/src/spec/base/apple/mod";
import {Os,Env,Arch as spec_Arch,type Target} from "../output/rustc_target/src/spec";
import {target} from "../output/rustc_target/src/spec/targets/aarch64_apple_ios_sim";
import {Ok,Err} from "../src/compat";

for(const text of ["10","10.12","10.12.6","9999.99.99","0.0.0","+1.+2.+0","65535.255.255","001.02.3",
  "","1.","1..2",".2","-1","+"," 2.0","2\n","２.1","🦀","10.2.3.4","65536.0","0.256.0","1.0.256","65536.🦀"]){
  const r=OSVersion.from_str(text);
  if("error" in r){console.log(r.error.kind());continue;}
  const v=r.value;
  console.log(v.fmt_pretty().toString(),v.fmt_full().toString());
}
const original=OSVersion.new(10,12,5),fmt=original.fmt_pretty();
original.patch=0;
const failure=Error("格式🦀");
for(let stop=0;stop<6;stop++){
  let events="",i=0;
  const result=fmt.fmt({write_str(s){
    events+="["+s+"]";
    return i++===stop?Err(failure):Ok(undefined);
  }});
  if("error" in result){console.log(events,result.error===failure);continue;} console.log(events,result.ok);
}
console.log(fmt.toString(),original.fmt_pretty().toString());

for(const os of [Os.MacOs,Os.IOs,Os.WatchOs,Os.TvOs,Os.VisionOs]){
  console.log(deployment_target_env_var(os),OSVersion.os_minimum_deployment_target(os).fmt_full().toString());
}
function minimum(os:Os,arch:spec_Arch,env:Env,name:string){
  const t:Target=target();
  t.options.os=os;t.options.env=env;t.arch=arch;t.llvm_target=name;
  console.log(OSVersion.minimum_deployment_target(t).fmt_full().toString());
}
minimum(Os.MacOs,spec_Arch.AArch64,Env.Unspecified,"arm64");
minimum(Os.MacOs,spec_Arch.X86_64,Env.Unspecified,"x86_64");
minimum(Os.IOs,spec_Arch.AArch64,Env.MacAbi,"arm64");
minimum(Os.IOs,spec_Arch.AArch64,Env.Sim,"arm64");
minimum(Os.IOs,spec_Arch.X86_64,Env.MacAbi,"arm64e");
minimum(Os.IOs,spec_Arch.X86_64,Env.MacAbi,"x86_64");
minimum(Os.TvOs,spec_Arch.AArch64,Env.Sim,"arm64");
minimum(Os.WatchOs,spec_Arch.AArch64,Env.Sim,"arm64");
minimum(Os.WatchOs,spec_Arch.AArch64,Env.Unspecified,"arm64_32-apple-watchos");
minimum(Os.WatchOs,spec_Arch.AArch64,Env.Unspecified,"arm64-apple-watchos");
console.log(base(Os.IOs,Arch.Arm64,TargetEnv.Simulator).v1);
for(const os of [Os.Linux,Os.Other("系統🍊")]){
  try{OSVersion.os_minimum_deployment_target(os);}
  catch{console.log("unreachable");continue;} throw Error("expected unreachable");
}

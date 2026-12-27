import {old_archs} from "../output/rustc_codegen_gcc/src/intrinsic/old_archs";

const args=Array.from(Bun.argv,String),out:string[]=[];
for(let i=2;i+1<args.length;i+=2){
  const result=old_archs(args[i],args[i+1]);
  out.push(typeof result==="number"?"!"+result:result.tag+" "+result.v0);
}
console.log(out.join("\n"));

import {expect,test} from "bun:test";
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {configure,configuredItems,hostCfg,rustTokens} from "../src/rust";
import {moduleIndex} from "../src/modules";
import {bodyModule} from "../src/body-emitter";
import {auditProbe,buildProbe} from "./native-audit";

const source=`
pub fn arch()->i32{
    #[cfg(target_arch="aarch64")]
    { 41 }
    #[cfg(target_arch="x86_64")]
    { 42 }
    #[cfg(any())]
    unimplemented!();
}
pub fn choose(x:bool)->i32{
    if x {return 1;}
    { 2 }
    #[cfg(any())] {panic!()};
    #[cfg(any())] if x {panic!()}else{panic!()};
    #[cfg(any())] std::unreachable![];
}
`;
test("a disabled statement consumes only its own semicolon",()=>{
  const cfg=hostCfg("arm64","linux");
  for(const suffix of ["panic!();","some::call![1];","some::run!{};","{0};","if true {1}else{2};","let v=0;"]){
    const run=(extra:string)=>configuredItems(rustTokens("fn f()->u8{{7}#[cfg(any())]"+suffix+extra+"}"),cfg).tokens;
    expect(run("")).toEqual(rustTokens("fn f()->u8{{7}}"));
    expect(run(";")).toEqual(rustTokens("fn f()->u8{{7};}"));
    expect(run("next();")).toEqual(rustTokens("fn f()->u8{{7}next();}"));
  }
  const input=rustTokens("fn f() { #[cfg(all())] panic!(); }");
  expect(configure(input,cfg)).toEqual(rustTokens("fn f(){panic!();}"));
  expect(configuredItems(rustTokens("fn f(){#[cfg(any())] panic!();}"),cfg).inactive).toBe(true);
  expect(configuredItems(rustTokens("fn f(){{7}#[cfg(any())] panic!();}"),cfg).inactive).toBe(false);
});
test("active tail values survive a disabled final macro on each target",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-cfg-tail-"));
  try{
    const root=join(dir,"sample"),file=join(root,"src/lib.rs");
    mkdirSync(join(root,"src"),{recursive:true});
    writeFileSync(join(root,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
    writeFileSync(file,source);
    for(const arch of ["arm64","x64"]){
      const cfg=hostCfg(arch,"linux"),out=join(dir,"out",arch),idx=moduleIndex(root,out,cfg);
      const target=idx.target(file),resolver=idx.resolver(file,target,()=>undefined,true);
      const tokens=configuredItems(rustTokens(source,true),cfg).tokens;
      const code=bodyModule(tokens,resolver.recordIndex!(),resolver);
      const name=arch==="arm64"?"41":"42";
      expect(code).toContain("return "+name+";");
      expect(code).toContain("return 2;");
      await Bun.write(target,code);
      await idx.writePaths(new Map([[file,code]]));
      const main=join(out,"main.ts"),tsconfig=join(out,"tsconfig.json");
      await Bun.write(main,'import {arch,choose} from "./src/lib"; console.log(arch(),choose(true),choose(false));');
      expect(auditProbe(dir,target,tsconfig).causes).toBe(0);
      const {causes,log,probe}=buildProbe(dir,main,tsconfig);
      expect(causes,log).toBe(0);
      for(const command of [[process.execPath,main],[probe]]){
        const result=Bun.spawnSync(command,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe(name+" 1 2\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},45000);

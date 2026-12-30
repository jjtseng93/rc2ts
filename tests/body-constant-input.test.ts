import {expect,test} from "bun:test";
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";

const upstream=`
pub struct Independent;
pub const CPU_NAME:&str="平臺";
pub const MAX_ITEM_COUNT:u32=0x1234;
pub const START_OFFSET:i16=-19;
pub const ESTIMATED_LATENCY:u64=10000000000000000;
#[cfg(target_arch="aarch64")]
pub const PLATFORM_ENABLED:bool=true;
#[cfg(target_arch="x86_64")]
pub const PLATFORM_ENABLED:bool=false;
`;
const consumer=`
use crate::options::{CPU_NAME as CPU, MAX_ITEM_COUNT, START_OFFSET, ESTIMATED_LATENCY};
pub fn native(name:&str)->bool{name==CPU}
pub fn count()->u32{MAX_ITEM_COUNT}
pub fn offset()->i16{START_OFFSET}
pub fn latency()->u64{ESTIMATED_LATENCY}
pub fn enabled()->bool{crate::options::PLATFORM_ENABLED}
`;
function setup(dir:string,options=upstream,source=consumer,arch="arm64",provider?:string){
  const app=join(dir,"app"),out=join(dir,arch),file=join(app,"src/caller.rs");
  mkdirSync(join(app,"src"),{recursive:true});
  writeFileSync(join(app,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
  writeFileSync(join(app,"src/lib.rs"),"pub mod options; pub mod caller;");
  writeFileSync(join(app,"src/options.rs"),options);
  writeFileSync(file,source);
  const index=moduleIndex(app,out,hostCfg(arch,"linux")),target=index.target(file);
  const r=index.resolver(file,target,()=>provider,true);
  return {index,file,out,target,emit:()=>bodyModule(rustTokens(source,true),r.recordIndex!(),r)};
}

test("standalone constants preserve type, exact value and configured owner",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-constant-input-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {file,index,out,target,emit}=setup(dir,upstream,consumer,arch);
      const code=emit();
      expect(code).toContain("import { CPU_NAME as CPU }");
      await Bun.write(target,code);
      await index.writePaths(new Map([[file,code]]));
      expect(await Bun.file(join(out,"src/options.ts")).exists()).toBe(false);
      expect(await Bun.file(join(out,"src/options.const.START_OFFSET.ts")).text())
        .toContain("export const START_OFFSET: number = -19;\n");
      const main=join(out,"main.ts"),cfg=join(out,"tsconfig.json");
      await Bun.write(main,`import {native,count,offset,latency,enabled} from "./src/caller";
console.log(native("平臺"),native("other"),count(),offset(),latency()===10000000000000000n,enabled());`);
      expect(auditProbe(dir,target,cfg).causes).toBe(0);
      const {causes,probe,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const command of [[process.execPath,main],[probe]]){
        const run=Bun.spawnSync(command,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("true false 4660 -19 true "+(arch==="arm64")+"\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},45000);
test("a complete module must export the same constant without reinterpretation",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-constant-provider-"));
  try{
    const src="use crate::options::START_OFFSET;pub fn read()->i16{START_OFFSET}";
    const provider="export const START_OFFSET: number = -19;";
    const read=(code:string)=>setup(dir,upstream,src,"arm64",code).emit();
    const code=read(provider);
    expect(code).toContain('import { START_OFFSET } from "sample/options";');
    for(const other of ["","export let START_OFFSET: number = -19;",provider.replace("19","29"),
      provider.replace("number","string"),provider.replace("-19","-19+1")])expect(()=>read(other)).toThrow(SyntaxError);
    for(const bad of ["const START_OFFSET:i16=-19;","pub const START_OFFSET:i16=40000;",
      "pub const START_OFFSET:u16=19;","pub const START_OFFSET:i16=-19i64;",
      "pub const START_OFFSET:i16=unresolved();","pub const START_OFFSET:i16=1-20;"])
      expect(setup(dir,"pub struct Other;"+bad,src).emit).toThrow(SyntaxError);
    expect(setup(dir,"pub const START_OFFSET:i16=-19;",src).emit).toThrow("unavailable constant provider");
    expect(setup(dir,"pub struct Other;pub const X:u8=1;",
      "use crate::options::X;pub fn read()->u8{X}").emit).toThrow("below similarity threshold");
  }finally{rmSync(dir,{recursive:true,force:true});}
});

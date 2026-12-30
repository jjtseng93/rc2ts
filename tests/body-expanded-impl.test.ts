import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";

const shape="pub struct Switches { pub bits:i32 }";
const model=shape+`
macro_rules! accessors {
    ($ty:ident { $( $method:ident, $mask:expr; )* }) => {
        impl $ty {
            $(pub fn $method(&self)->bool { self.bits & $mask != 0 })*
            pub fn enable(&mut self, mask:i32) { self.bits |= mask; }
            #[cfg(any())] pub fn removed(&self)->bool { false }
            fn private(&self)->bool { true }
        }
    };
}
accessors!(Switches { summary, 1; details, 4; });
`;
const user=`
use crate::model::Switches;
pub fn ready(flags:&Switches)->bool { flags.summary() && flags.details() }
pub fn set(flags:&mut Switches, mask:i32) { flags.enable(mask); }
`;
const main=`import {Switches} from "./model";
import {ready,set} from "./run";
const flags=new Switches({bits:1});
if(ready(flags))throw Error("initial");
set(flags,4);
if(!ready(flags)||flags.bits!==5)throw Error("enabled");
`;
test("struct method inputs come from the configured inherent impl of a declarative macro",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-expanded-impl-"));
  try{
    const base=join(dir,"sample"),provider=join(base,"src/model.rs"),file=join(base,"src/run.rs");
    await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
    await Bun.write(join(base,"src/lib.rs"),"pub mod model;pub mod run;");
    await Bun.write(provider,model);
    await Bun.write(file,user);
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),idx=moduleIndex(base,out,hostCfg(arch,"linux"));
      const m=idx.resolver(provider,idx.target(provider),()=>undefined,true),ctx=m.recordIndex!();
      const expanded=ctx.scope.expandedImpls();
      expect(expanded).toHaveLength(1);
      const code=bodyModule([...rustTokens(shape),...expanded[0].row],ctx,m);
      const emit=(source:string)=>{
        const r=idx.resolver(file,idx.target(file),dep=>dep===provider?code:undefined,true);
        return bodyModule(rustTokens(source,true),r.recordIndex!(),r);
      };
      const ts=emit(user),files=new Map([[file,ts],[provider,code]]);
      expect(ts).toContain("flags.summary() && flags.details()");
      expect(ts).toContain("flags.enable(mask)");
      for(const [f,s] of files)await Bun.write(idx.target(f),s);
      await idx.writePaths(files);
      const config=join(out,"tsconfig.json"),entry=join(out,"src/main.ts");
      await Bun.write(entry,main);
      for(const f of files.keys())expect(auditProbe(dir,idx.target(f),config).causes).toBe(0);
      const built=buildProbe(dir,entry,config);
      expect(built.causes,built.log).toBe(0);
      for(const cmd of [[process.execPath,entry],[built.probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
      }
      for(const bad of [
        user.replace("flags.summary()","flags.removed()"),
        user.replace("flags.summary()","flags.private()"),
        user.replace("flags.summary()","flags.unknown()"),
        user.replace("flags.enable(mask)","flags.enable(false)"),
        user.replace("&mut Switches","&Switches"),
      ])expect(()=>emit(bad)).toThrow(SyntaxError);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

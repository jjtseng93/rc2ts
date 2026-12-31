import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {moduleIndex} from "../src/modules";
import {bodyModule} from "../src/body-emitter";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";

const model=`
#[derive(Copy,Clone,PartialEq)]
enum Status {
    Retry = 2,
    Accepted = 7,
    #[cfg(target_arch="aarch64")]
    Escalated,
    Failed,
}
pub mod client;
`;
const check=`
use super::Status as Code;
pub(super) fn finished(status:Code)->bool {
    matches!(status,Code::Accepted|Code::Failed)
}`;
async function sample(dir:string,arch:string,input=model){
  const app=join(dir,"app"),out=join(dir,arch),client=join(app,"src/jobs/client.rs"),other=join(app,"src/other.rs");
  await Bun.write(join(app,"Cargo.toml"),'[package]\nname="jobs"\nedition="2024"\n');
  await Bun.write(join(app,"src/lib.rs"),"pub mod jobs; pub mod other;");
  await Bun.write(join(app,"src/jobs/mod.rs"),input);
  await Bun.write(client,check);await Bun.write(other,check.replace("super::","crate::jobs::"));
  const idx=moduleIndex(app,out,hostCfg(arch,"linux"));
  function open(file:string){
    const target=idx.target(file),r=idx.resolver(file,target,()=>undefined,true),ctx=r.recordIndex!();
    return {target,ctx,emit:(code:string)=>bodyModule(rustTokens(code,true),ctx,r)};
  }
  return {out,idx,client,allowed:open(client),sibling:open(other)};
}

test("visible parent ordinals preserve selected values, private imports stay in their own subtree",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-private-units-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {out,idx,client,allowed,sibling}=await sample(dir,arch);
      const ts=allowed.emit(check);
      expect(ts).toContain("Status as Code");
      await Bun.write(allowed.target,ts);
      await idx.writePaths(new Map([[client,ts]]));
      const main=join(out,"main.ts"),cfg=join(out,"tsconfig.json");
      await Bun.write(main,`import {finished} from "./src/jobs/client";
import {Status} from "enum:jobs::jobs::Status";
console.log(Status.Failed,finished(Status.Retry),finished(Status.Accepted),finished(Status.Failed));`);
      expect(auditProbe(dir,allowed.target,cfg).causes).toBe(0);
      const {causes,probe,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const r=Bun.spawnSync(cmd,{cwd:out});
        expect(r.exitCode,r.stderr.toString()).toBe(0);
        expect(r.stdout.toString()).toBe((arch==="arm64"?9:8)+" false true true\n");
      }
      expect(()=>sibling.emit(check.replace("super::","crate::jobs::"))).toThrow();
      expect(()=>sibling.ctx.typeImport(allowed.ctx.scope,["super","Status"])).toThrow(/cannot project|unresolved type/);
      expect(()=>allowed.ctx.typeImport(allowed.ctx.scope,["super","Status"],true)).toThrow();
    }
    const altered=await sample(dir,"x64","#[replace_enum]"+model);
    expect(()=>altered.allowed.emit(check)).toThrow();
    const {allowed}=await sample(dir,"arm64","enum E { X } pub mod client;");
    expect(()=>allowed.ctx.typeImport(allowed.ctx.scope,["super","E"])).toThrow(/60%/);
  }finally{rmSync(dir,{recursive:true,force:true});}
},45000);

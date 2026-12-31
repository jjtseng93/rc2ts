import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {bodyModule} from "../src/body-emitter";
import {buildProbe} from "./native-audit";

const prelude=`pub mod marker{pub trait Copy{} pub trait Sized{}}
pub mod option{pub enum Option<T>{None,Some(T)}}
pub mod result{pub enum Result<T,E>{Ok(T),Err(E)}}
pub mod cmp{pub trait Eq{}}
pub mod convert{pub trait TryFrom<T>{}}
pub mod fake{pub enum Option<T>{Empty,Full(T)}}
pub mod prelude{
  pub mod rust_2018{
    pub use crate::marker::{Copy,Sized};
    pub use crate::cmp::Eq;
    pub use crate::option::Option::{self,None,Some};
    pub use crate::result::Result::{self,Ok,Err};
  }
  pub mod rust_2024{pub use super::rust_2018::*;pub use crate::convert::TryFrom;}
}`;
async function fixture(dir:string,arch:string,edition:string,core:string|undefined,header="#![no_std]",extra=""){
  const app=join(dir,"app"),lib=join(dir,"library"),out=join(dir,arch);
  if(core){
    await Bun.write(join(lib,"core/Cargo.toml"),'[package]\nname="core"\nedition="2024"\n');
    await Bun.write(join(lib,"core/src/lib.rs"),core);
  }
  await Bun.write(join(app,"Cargo.toml"),'[package]\nname="app"\nedition="'+edition+'"\n');
  await Bun.write(join(app,"src/lib.rs"),header+"\npub mod api;");
  const file=join(app,"src/api.rs");
  const source=extra+`
pub fn original(value:Option<u32>)->Option<u32>{value}
pub fn valid(value:Option<u32>)->bool{value.is_some()}
pub fn answer(value:u32)->Option<u32>{Some(value)}`;
  await Bun.write(file,source);
  const index=moduleIndex(app,out,hostCfg(arch,"linux"),new Map(),core?lib:undefined);
  const target=index.target(file);
  const r=index.resolver(file,target,()=>undefined,true),ctx=r.recordIndex!();
  return {file,index,target,out,has:(key:string)=>ctx.scope.prelude(key),emit:()=>bodyModule(rustTokens(source,true),ctx,r)};
}

test("no_std keeps core type and variant imports through child modules and edition changes",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-core-prelude-"));
  try{
    for(const arch of ["arm64","x64"])for(const core of [prelude,undefined]){
      const {index,has,emit,file,target,out}=await fixture(dir,arch,"2024",core);
      for(const name of ["Copy","Sized","Eq","Option","None","Some","Result","Err","Ok","TryFrom"])
        expect(has(name),name).toBe(true);
      for(const name of ["Vec","String","Box","format","println","ToOwned","ToString","RandomState"])
        expect(has(name),name).toBe(false);
      const ts=emit();
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const main=join(out,"main.ts");
      await Bun.write(main,`import {answer,original,valid} from "./src/api";
console.log(valid(original(null)),valid(answer(9)),original(answer(0)));`);
      const {causes,probe,log}=buildProbe(dir,main,join(out,"tsconfig.json"));
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("false true 0\n");
      }
      expect((await fixture(dir,arch,"2018",core)).has("TryFrom")).toBe(false);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);

test("no_std never restores a disabled, missing, shadowed or substituted core binding",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-disabled-core-"));
  try{
    const check=(data=prelude,header="#![no_std]",extra="")=>fixture(dir,"arm64","2024",data,header,extra);
    for(const [i,make] of [
      ()=>check(prelude,"#![no_core]"),
      ()=>check(prelude,"#![no_std]#![no_implicit_prelude]"),
      ()=>check(prelude,"#![no_implicit_prelude]#![no_std]"),
      ()=>check(prelude.replace("pub use crate::option::Option::{self,None,Some};","")),
      ()=>check(prelude.replace("crate::option::Option::{self,None,Some}","crate::fake::Option")),
      ()=>check(prelude,undefined,"use unresolved::*;"),
      ()=>check(prelude,undefined,"use unknown::Other as Option;"),
      ()=>check(prelude,undefined,"pub struct Option;"),
    ].entries()){
      const input=await make();
      expect(input.has("Option"),"case "+i).toBe(false);
      expect(input.emit).toThrow(SyntaxError);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
});

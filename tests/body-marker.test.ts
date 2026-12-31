import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {auditProbe,buildProbe} from "./native-audit";
import {standardFixture} from "./body-standard-fixture";

const source=`use std::marker::PhantomData as Marker;
pub struct Witness<T>{
    pub label: char,
    pub marker: Marker<fn() -> T>,
}
pub fn mark<T>(label:char) -> Witness<T>{
    Witness { label, marker: Marker }
}
pub fn selected() -> Marker<u32>{Marker::<u32>}
pub fn initial() -> Marker<u32>{Default::default()}
#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub struct Slot {
    pub index: u32,
    pub tag: Marker<u8>,
}
pub fn slot(index: u32) -> Slot {
    Slot { index, tag: Marker }
}`;

test("unit markers keep generic signatures, aliases and the original zero-sized value",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-phantom-"));
  try{
    for(const arch of ["arm64","x64"]){
      const input=arch==="x64"?source.replace("std::marker::PhantomData as Marker","core::marker::PhantomData").replaceAll("Marker","PhantomData"):source;
      const {out,ts,target,cfg,main}=await standardFixture(dir,input,arch);
      expect(ts).toContain(arch==="arm64"?"PhantomData as Marker":"import { PhantomData }");
      expect(ts).toContain("() => T");
      await Bun.write(main,`import {mark,selected,initial,slot,Slot} from "./src/subject";
import {PhantomData} from "@rc2ts/host";
const item=mark<string>("🐧"),a=slot(3),b=a.clone();
if(initial()!==PhantomData)throw Error("marker");
console.log(item.label,item.marker===PhantomData,selected()===PhantomData);
console.log(b.tag===a.tag,a.eq(b),a.eq(slot(4)),Slot.default().index);`);
      const typed=Bun.spawnSync([process.execPath,"check","--no-script","--strict","--no-follow-imports",target,main],{cwd:out});
      expect(typed.exitCode,typed.stdout.toString()+typed.stderr.toString()).toBe(0);
      expect(auditProbe(dir,target,cfg).causes).toBe(0);
      const {probe,causes,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const r=Bun.spawnSync(cmd,{cwd:out});
        expect(r.exitCode,r.stderr.toString()).toBe(0);
        expect(r.stdout.toString()).toBe("🐧 true true\ntrue true false 0\n");
      }
    }
    for(const s of [
      source.replace("Marker::<u32>","Marker::<u8>"),
      source.replace("Marker<u8>","Marker<u8,u32>"),
      source.replace("use std::marker::PhantomData as Marker;","pub struct Marker<T>(T);"),
      source.replace("Marker<fn() -> T>","Marker<Unknown>"),
      source.replace("Clone, Copy","Debug, Clone, Copy"),
    ])await expect(standardFixture(dir,s,"arm64")).rejects.toThrow(SyntaxError);
    await expect(standardFixture(dir,source,"arm64",{
      modules:{marker:"pub trait Copy {} pub struct PhantomData<T>(T);"}
    })).rejects.toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

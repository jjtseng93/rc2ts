import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";

const models=`
pub struct Reading<T> { pub observed: T, private: T }
impl<T> Reading<T> {
    pub fn selected(&self) -> &T { &self.private }
    pub fn replace(&mut self, next: T) { self.private = next; }
}
pub struct Counter { pub count: usize }
impl Counter {
    pub fn above(&self, minimum: usize) -> bool { self.count > minimum }
}
`;
const caller=`
use crate::model::{Reading as Sample, Counter};
use crate::common::in_range as included;
pub fn eligible(reading: &Sample<i32>, counter: &Counter, minimum: usize) -> bool {
    let selected = *reading.selected();
    counter.above(minimum) && included(selected, 0, reading.observed)
}
pub fn adjust(reading: &mut Sample<i32>, delta: i32) {
    let previous = *reading.selected();
    reading.replace(previous + delta);
}
`;
const common=`
pub fn in_range(value: i32, lower: i32, upper: i32) -> bool {
    lower <= value && value < upper
}
`;
async function setup(dir:string,rust=caller,model=models,arch="arm64"){
  const base=join(dir,"sample"),out=join(dir,"out",arch);
  await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
  const rs=(name:string)=>join(base,"src",name+".rs");
  const file=rs("consumer"),helper=rs("common");
  await Bun.write(rs("lib"),"pub mod consumer; pub mod model; pub mod common;");
  await Bun.write(rs("model"),model);
  await Bun.write(file,rust);
  await Bun.write(helper,common);
  const index=moduleIndex(base,out,hostCfg(arch,"linux"));
  const render=(file:string,rs:string,load:(dep:string)=>string|undefined)=>{
    const resolver=index.resolver(file,index.target(file),load,true);
    return bodyModule(rustTokens(rs,true),resolver.recordIndex!(),resolver);
  };
  const code=render(helper,common,()=>undefined);
  return {index,file,helper,out,code,run:(provider:string|undefined)=>render(file,rust,dep=>dep===helper?provider:undefined)};
}

test("verified field and method inputs can be borrowed across a named import",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-inputs-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {index,file,helper,out,code,run}=await setup(dir,caller,models,arch);
      const ts=run(code);
      expect(ts).toContain('import type { Reading as Sample, Counter } from "./@consumer";');
      expect(ts).toContain('import { in_range as included } from "sample/common";');
      expect(ts).toContain("reading.replace(previous + delta)");
      await Bun.write(index.target(file),ts);
      await Bun.write(index.target(helper),code);
      await index.writePaths(new Map([[file,ts],[helper,code]]));
      const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
      const input=await Bun.file(join(out,"src/@consumer.d.ts")).text();
      expect(input).toContain("selected(): T;");
      expect(input).toContain("replace(x0: T): void;");
      expect(input).not.toContain("private:");
      await Bun.write(main,`import {eligible,adjust} from "./src/consumer";
class Reading {
    observed = 7;
    current = 2;
    selected() { return this.current; }
    replace(n:number) { this.current = n; }
}
const reading = new Reading();
const counter = { above: (n:number)=>n<5 };
console.log(eligible(reading,counter,3),eligible(reading,counter,7));
adjust(reading,8);
console.log(eligible(reading,counter,3),reading.current);
`);
      expect(auditProbe(dir,index.target(file),cfg).causes).toBe(0);
      const {probe,causes,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const r=Bun.spawnSync(cmd,{cwd:out});
        expect(r.exitCode,r.stderr.toString()).toBe(0);
        expect(r.stdout.toString()).toBe("true false\nfalse 10\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},45000);
test("a declaration alone cannot supply executable imports or unproven receiver operations",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-input-errors-"));
  try{
    const {run}=await setup(dir);
    for(const code of [undefined,"","export type in_range = boolean;"])expect(()=>run(code)).toThrow();
    for(const [source,model] of [
      [caller.replace("reading.observed","reading.private"),models],
      [caller.replace("reading: &mut","reading: &"),models],
      [caller.replace("minimum: usize","minimum: bool"),models],
      [caller,models.replace("pub fn selected","fn selected")],
      [caller,models.replace("impl<T>","impl<T: Clone>")],
      [caller.replace("reading.replace(previous + delta)","reading.replace(false)"),models],
      [caller.replace("reading.replace(previous + delta)","reading.replace()"),models],
      [caller.replace("reading.replace(previous + delta)","reading.replace_if_needed(delta)"),models],
    ]){
      const {run,code}=await setup(dir,source,model);
      expect(()=>run(code)).toThrow(SyntaxError);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
});

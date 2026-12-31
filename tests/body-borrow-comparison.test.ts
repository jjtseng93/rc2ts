import {expect,test} from "bun:test";
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";
const model=`
use std::ops::Deref;
pub struct Holder { value: Data }
pub struct Data { pub label:String, pub info:Option<String> }
impl Deref for Holder {
    type Target = Data;
    fn deref(&self)->&Self::Target { &self.value }
}`;
const imports=`use crate::model::Holder;
use core::result::Result;
use core::option::Option;
`;
function fixture(dir:string,source:string,arch="arm64"){
  const base=join(dir,"sample"),src=join(base,"src"),out=join(dir,"out",arch);
  mkdirSync(src,{recursive:true});
  writeFileSync(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
  writeFileSync(join(src,"lib.rs"),"pub mod model; pub mod consumer;");
  writeFileSync(join(src,"model.rs"),model);
  const file=join(src,"consumer.rs");
  writeFileSync(file,source);
  const idx=moduleIndex(base,out,hostCfg(arch,"linux")),target=idx.target(file);
  const r=idx.resolver(file,target,()=>undefined,true);
  const ts=bodyModule(rustTokens(source,true),r.recordIndex!(),r);
  return {idx,out,file,target,ts};
}
const sample=imports+`
pub fn check(h:&Holder)->Result<(),String>{
    if h.label=="🦀" && matches!(h.info,Some(_)) { Ok(()) }
    else { Err(String::from("missing")) }
}
pub fn reverse(h:&Holder,s:&str)->Option<bool>{ Some(s!=h.label) }
pub fn describe(h:&Holder)->String{format!("{{label}} {}",h.label)}
pub fn literal()->String{format!("字面🦀")}
`;
test("read-only comparison of a non-Copy Deref target borrows once",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-deref-read-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {idx,out,file,target,ts}=fixture(dir,sample,arch);
      expect(ts).toContain("h.deref().label");
      expect(ts).toContain("h.deref().info");
      expect(ts).toContain('return "字面🦀";');
      await Bun.write(target,ts);await idx.writePaths(new Map([[file,ts]]));
      const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
      await Bun.write(main,`import {check,reverse,describe,literal} from "./src/consumer";
class Data { label="🦀"; info:string|null="present"; }
class Holder {
    reads=0;
    data=new Data();
    deref(){this.reads++;return this.data;}
}
const holder=new Holder();
console.log(check(holder).ok,reverse(holder,"🦀"),holder.reads);
holder.data.info=null;
console.log(check(holder).ok,reverse(holder,"a"),holder.reads);
holder.data.label="other";
console.log(check(holder).ok,holder.reads);
console.log(describe(holder),literal(),holder.reads);`);
      expect(auditProbe(dir,target,cfg).causes).toBe(0);
      const {causes,probe,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const result=Bun.spawnSync(cmd,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe("true false 3\nfalse true 6\nfalse 7\n{label} other 字面🦀 8\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},45000);
test("comparison support cannot move a field, assign via shared Deref or shadow an explicit sum type",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-deref-reject-"));
  try{
    const emit=(body:string)=>fixture(dir,imports+body);
    expect(()=>emit("pub fn take(h:&Holder)->String{h.label}")).toThrow(/E0507/);
    expect(()=>emit("pub fn take(h:&Holder)->bool{matches!(h.info,Some(x))}")).toThrow();
    expect(()=>emit('pub fn set(h:&mut Holder){h.label=String::from("x");}')).toThrow();
    expect(()=>emit("use core::result::Result; pub fn take()->Result<(),String>{Ok(())}")).toThrow();
    expect(()=>emit('pub fn bad(h:&Holder)->String{format!("unused",h.label)}')).toThrow();
    expect(()=>emit('pub fn bad()->String{format!("{missing}")}')).toThrow();
    expect(()=>emit("pub struct Option; pub fn take()->Option{Option}")).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
});

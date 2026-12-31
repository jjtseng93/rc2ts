import {expect,test} from "bun:test";
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";

const model=`
use std::borrow::Cow as Storage;
pub type Fixed<T> = Storage<'static,T>;
pub struct Record { pub text: Fixed<str>, pub value: Storage<'static,str> }`;
const sample=`
use std::borrow::Cow;
use crate::model::Record;
pub fn valid(r:&Record)->bool{r.text=="千" && "千"==r.text}
pub fn differs(r:&Record,s:String)->bool{r.value!=s || s!=r.value}
pub fn both(r:&Record,s:Cow<'_,str>)->bool{s==r.text}
pub fn borrowed(r:&Cow<'_,str>,s:&str)->bool{s==r && r==s}
`;
function fixture(dir:string,source:string,input=model,arch="arm64"){
  const base=join(dir,"sample"),src=join(base,"src"),out=join(dir,"out",arch);
  mkdirSync(src,{recursive:true});
  writeFileSync(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
  writeFileSync(join(src,"lib.rs"),"pub mod model; pub mod consumer;");
  writeFileSync(join(src,"model.rs"),input);
  const file=join(src,"consumer.rs");
  writeFileSync(file,source);
  const idx=moduleIndex(base,out,hostCfg(arch,"linux")),target=idx.target(file);
  const r=idx.resolver(file,target,()=>undefined,true);
  const ts=bodyModule(rustTokens(source,true),r.recordIndex!(),r);
  return {idx,out,file,target,ts};
}
test("read-only projected strings and tagged Cow values compare by text",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-cow-text-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {idx,out,file,target,ts}=fixture(dir,sample,model,arch);
      expect(ts).toContain("r.value.as_ref()");
      expect(ts).not.toContain("r.text.as_ref()");
      await Bun.write(target,ts);await idx.writePaths(new Map([[file,ts]]));
      const inputs=await Bun.file(join(out,"src/@consumer.d.ts")).text();
      expect(inputs).toContain("readonly text: string;");
      expect(inputs).toContain('import("@rc2ts/cow-values").Cow<string>');
      const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
      await Bun.write(main,`import {valid,differs,both,borrowed} from "./src/consumer";
import {Cow} from "@rc2ts/cow-values";
const a={text:"千",value:Cow.Owned("千")},b={text:"千",value:Cow.Borrowed("千")};
console.log(valid(a),valid(b),both(a,b.value),borrowed(a.value,"千"));
console.log(differs(a,"千"),differs(b,"千山"),both(b,Cow.Borrowed("")),borrowed(b.value,"千山"));
console.log(a.value.tag,b.value.tag);`);
      expect(auditProbe(dir,target,cfg).causes).toBe(0);
      const {causes,probe,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const result=Bun.spawnSync(cmd,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe("true true true true\nfalse true false false\nOwned Borrowed\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},45000);
test("Cow comparison rejects unrelated aliases, mismatched references and byte vectors",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-cow-wrong-"));
  try{
    const check='use crate::model::Record; fn valid(r:&Record)->bool{ r.text=="千" }';
    for(const bad of [
      model.replace("use std::borrow::Cow as Storage;","pub struct Storage<'a,T>{pub v:&'a T}"),
      model.replace("Storage<'static,T>","Box<T>"),
      model.replace("Fixed<str>","Fixed<[u8]>"),
      model.replace("Fixed<T>","Fixed<T: Sized>"),
    ])expect(()=>fixture(dir,check,bad)).toThrow();
    expect(()=>fixture(dir,'use crate::model::Record; fn clear(r:&mut Record){r.text=r.value;}')).toThrow();
    const cmp=(ty:string)=>fixture(dir,`use std::borrow::Cow; fn cmp(r:Cow<'_,str>,s:${ty})->bool{r==s}`);
    for(const ty of ["Cow<'_,[u8]>","&String","&Cow<'_,str>","&&str"])expect(()=>cmp(ty)).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
});

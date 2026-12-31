import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {auditProbe,buildProbe} from "./native-audit";
import {standardFixture} from "./body-standard-fixture";

const convert=`pub trait Into<T>: Sized {fn into(self)->T;}
pub trait From<T>: Sized {fn from(value:T)->Self;}
impl<T,U> Into<U> for T where U:From<T>,{fn into(self)->U{U::from(self)}}
impl<T> From<T> for T {fn from(t:T)->T{t}}`;
const prelude="pub use core::convert::{Into,From};";
const small="impl From<Small> for Broad { fn from(s:Small)->Self {Broad {code:s.id}} }";
const inputs=`pub struct Small {pub id:u32}
pub struct Broad {pub code:u32}
${small}
impl From<&'static str> for Broad { fn from(s:&'static str)->Broad {Broad{code:s.len() as u32}} }
pub struct Sink {}
impl Sink {
  pub fn accept(&self, payload:impl Into<Broad>)->bool{payload.into().code!=0}
  pub fn ignore(&self, _payload:impl core::convert::Into<Broad>)->bool{true}
}`;
const source=`use crate::inputs::{Small,Broad,Sink};
pub fn direct(s:&Sink, big:Broad)->bool {s.accept(big)}
pub fn forward(s:&Sink, tiny:Small)->bool {s.accept(tiny)}
pub fn literal(s:&Sink)->bool {s.accept("🦀")}
pub fn lazy(s:&Sink, tiny:Small)->bool {s.ignore(tiny)}
pub fn code(big:&Broad)->u32 {big.code}
pub fn id(tiny:&Small)->u32 {tiny.id}
`;
test("external impl Into forwards the source value and projects only proven inputs",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-into-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {ts,main,out,target,cfg}=await standardFixture(dir,source,arch,{modules:{convert},inputs,prelude});
      expect(ts).toContain("s.accept(tiny)");
      expect(ts).toContain("s.ignore(tiny)");
      expect(ts).not.toContain(".into(");
      const view=await Bun.file(join(out,"src/@subject.d.ts")).text();
      expect(view.match(/\baccept\(x0:/g)).toHaveLength(3);
      await Bun.write(main,`import {direct,forward,literal,lazy} from "./src/subject";
const big={code:7},tiny={id:0};
const sink={
  accept(raw:object|string){return raw===big||raw==="🦀";},
  ignore(raw:object){return raw===tiny;}
};
console.log(direct(sink,big),forward(sink,tiny),literal(sink),lazy(sink,tiny));`);
      const typed=Bun.spawnSync([process.execPath,"check","--no-script","--strict","--no-follow-imports",target,main],{cwd:out});
      expect(typed.exitCode,typed.stdout.toString()+typed.stderr.toString()).toBe(0);
      const module=auditProbe(dir,target,cfg),mixed=buildProbe(dir,main,cfg);
      expect(module.causes,module.log).toBe(0);
      expect(mixed.causes,mixed.log).toBe(0);
      for(const cmd of [[process.execPath,main],[mixed.probe]]){
        const res=Bun.spawnSync(cmd,{cwd:out});
        expect(res.exitCode,res.stderr.toString()).toBe(0);
        expect(res.stdout.toString()).toBe("true false true true\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);
test("Into checks canonical traits, both blankets, exact From evidence and string lifetimes",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-into-invalid-"));
  try{
    const translate=(i=inputs,c=convert,s=source)=>standardFixture(dir,s,"arm64",{modules:{convert:c},inputs:i,prelude});
    for(const other of [
      inputs.replace(small,""),inputs+small,
      inputs.replace("fn from(s:Small)","fn from(s:Broad)"),
      inputs.replace("fn from(s:Small)","fn from(s:&mut Small)"),
      inputs.replace("->Self {Broad {code:s.id}}","->Self {}"),
      inputs.replace("fn from(s:Small)->Self","fn from(s:Small)->Small"),
      inputs.replace("impl From<Small>","impl From<Broad>"),
      "pub trait From<T>{fn from(t:T)->Self;} "+inputs,
      "pub trait Into<T>{fn into(self)->T;} "+inputs
    ])await expect(translate(other)).rejects.toThrow(SyntaxError);
    for(const other of [
      convert.replace("U::from(self)","loop{}"),
      convert.replace("U:From<T>","T:From<U>"),
      convert.replace("->T{t}","->T{loop{}}"),
      convert.replace("fn into(self)->T;","fn into(&self)->T;")
    ])await expect(translate(inputs,other)).rejects.toThrow(SyntaxError);
    for(const extra of [
      "pub fn bad(s:&Sink,x:&str)->bool{s.accept(x)}",
      "pub fn bad(s:&Sink,x:&Small)->bool{s.accept(x)}",
      "pub fn bad(s:&Sink,x:u32)->bool{s.accept(x)}"
    ])await expect(translate(inputs,convert,source+extra)).rejects.toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

const strings=`use core::fmt;
pub struct String {}
pub trait ToString {fn to_string(&self)->String;}
impl<T:fmt::Display+?Sized> ToString for T {
    fn to_string(&self)->String { <Self as SpecToString>::spec_to_string(self) }
}`;
const labels=`pub struct Labels {}
impl Labels {
    pub fn display(&self, label:impl ToString)->String {label.to_string()}
}`;
const calls=`use crate::inputs::Labels;
pub fn update(s:&Labels, label:&str)->String {s.display(label)}
pub fn owned(s:&Labels, label:String)->String {s.display(label)}
pub fn literal(s:&Labels)->String {s.display("🧭")}
`;
test("ToString accepts the original borrowed or owned text at the call site",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-to-string-"));
  try{
    const options={alloc:{string:strings},modules:{fmt:"pub trait Display {}"},inputs:labels,
      prelude:"pub use alloc::string::ToString;"};
    for(const arch of ["arm64","x64"]){
      const {ts,main,out,target,cfg}=await standardFixture(dir,calls,arch,options);
      expect(ts.match(/s\.display\(label\)/g)).toHaveLength(2);
      await Bun.write(main,`import {update,owned,literal} from "./src/subject";
const labels={display(value:string){return "#"+value;}};
console.log(update(labels,"茶"),owned(labels,"🦀"),literal(labels));`);
      const typed=Bun.spawnSync([process.execPath,"check","--no-script","--strict","--no-follow-imports",target,main],{cwd:out});
      expect(typed.exitCode,typed.stdout.toString()+typed.stderr.toString()).toBe(0);
      const module=auditProbe(dir,target,cfg),mixed=buildProbe(dir,main,cfg);
      expect(module.causes,module.log).toBe(0);
      expect(mixed.causes,mixed.log).toBe(0);
      for(const cmd of [[process.execPath,main],[mixed.probe]]){
        const res=Bun.spawnSync(cmd,{cwd:out});
        expect(res.exitCode,res.stderr.toString()).toBe(0);
        expect(res.stdout.toString()).toBe("#茶 #🦀 #🧭\n");
      }
    }
    for(const args of [
      {...options,alloc:{string:strings.replace("fmt::Display","fmt::Debug")}},
      {...options,inputs:"pub trait ToString {} "+labels},
      {...options,alloc:{string:strings.replace("fn to_string(&self)->String;","fn other(&self)->String;")}}
    ])await expect(standardFixture(dir,calls,"arm64",args)).rejects.toThrow(SyntaxError);
    const fake="pub struct Text{pub n:u32} pub fn bad(s:&Labels,x:Text)->String{s.display(x)}";
    await expect(standardFixture(dir,calls+fake,"arm64",options)).rejects.toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);

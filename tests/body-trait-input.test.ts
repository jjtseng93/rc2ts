import {expect,test} from "bun:test";
import {mkdtempSync,realpathSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";
const model=`
pub struct Packet<'a>{pub n:i32,pub title:&'a str}
impl<'a> Packet<'a>{
    pub fn duplicate(&self)->Self{Packet{n:self.n,title:self.title}}
    pub fn bump(&mut self,x:i32)->i32 {self.n+=x;self.n}
}
pub trait Inspect<'a> {
    fn label(&self)->&'a str;
    fn adjust(&mut self, delta:i32);
}
impl<'a> Inspect<'a> for Packet<'a>{
    fn label(&self)->&'a str {self.title}
    fn adjust(&mut self, delta:i32){self.n+=delta;}
}
pub trait Offset{
    fn offset(&self,x:i32)->i32;
}
impl<'a> Offset for Packet<'a>{
    fn offset(&self,x:i32)->i32{self.n+x}
}
`;
const user=`
use crate::model::{Packet,Inspect as View,Offset};
pub fn run<'a>(p:&mut Packet<'a>,d:i32)->i32 {
    p.adjust(d);
    p.offset(d)
}
pub fn temporary<'a>(p:&Packet<'a>)->i32 {p.duplicate().bump(5)}
pub fn name<'a>(p:&Packet<'a>)->&'a str {p.label()}
`;
const entry=`import {Packet} from "./model";
import {run,name,temporary} from "./run";
const p=new Packet<"sample">({n:7,title:"台灣"});
if(temporary(p)!==12)throw Error("temporary");
if(run(p,4)!==15||p.n!==11||name(p)!=="台灣")throw Error("method");
`;
async function fixture(dir:string,arch:string,definition=model,caller=user){
  const base=join(dir,"sample"),out=join(dir,arch),provider=join(base,"src/model.rs"),file=join(base,"src/run.rs");
  await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
  await Bun.write(join(base,"src/lib.rs"),"pub mod model;pub mod run;");
  await Bun.write(provider,definition);
  await Bun.write(file,caller);
  const idx=moduleIndex(base,out,hostCfg(arch,"linux"));
  const emit=(f:string,s:string,code?:string)=>{
    const r=idx.resolver(f,idx.target(f),dep=>dep===provider?code:undefined,true);
    return bodyModule(rustTokens(s,true),r.recordIndex!(),r);
  };
  return {idx,out,file,provider,render:()=>emit(provider,definition),call:(code?:string)=>emit(file,caller,code)};
}

test("named and aliased input traits use the checked receiver and preserve the original call",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-trait-input-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {idx,out,file,provider,render,call}=await fixture(dir,arch);
      const code=render(),ts=call(code);
      expect(ts).toContain("Inspect as View");
      expect(ts).toContain('(p satisfies Pick<View<$a>, "adjust">).adjust(d)');
      expect(ts).toContain("(p satisfies Offset).offset(d)");
      expect(()=>call(code.replace("class Packet<$a>","class Packet<$b>"))).toThrow();
      const modules=new Map([[file,ts],[provider,code]]);
      for(const [f,s] of modules)await Bun.write(idx.target(f),s);
      await idx.writePaths(modules);
      const config=join(out,"tsconfig.json"),main=join(out,"src/main.ts");
      await Bun.write(main,entry);
      for(const f of modules.keys())expect(auditProbe(dir,idx.target(f),config).causes).toBe(0);
      const built=buildProbe(dir,main,config);
      expect(built.causes,built.log).toBe(0);
      for(const cmd of [[process.execPath,main],[built.probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("missing, ambiguous, incomplete, mismatched and immutable trait calls fail",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-trait-errors-"));
  try{
    const other=`pub trait Alt { fn offset(&self,x:i32)->i32; }
      impl<'a> Alt for Packet<'a> { fn offset(&self,x:i32)->i32 {self.n-x} }`;
    for(const [definition,caller] of [
      [model,user.replace(",Offset","")],
      [model+other,user.replace(",Offset",",Offset,Alt")],
      [model.replace("fn label(&self)->&'a str {self.title}",""),user],
      [model.replace("fn offset(&self,x:i32)->i32;","fn offset(&self,x:bool)->i32;"),user],
      [model.replace("fn offset(&self,x:i32)->i32;","fn offset(&self,x:i32)->bool;"),user],
      [model,user.replace("p:&mut Packet","p:&Packet")],
      [model,user.replace("p.duplicate().bump(5)","let tmp=p.duplicate(); tmp.bump(5)")],
      [model,user.replace("p.offset(d)","p.offset(false)")],
    ]){
      const {call}=await fixture(dir,"arm64",definition,caller);
      expect(()=>call()).toThrow(SyntaxError);
    }
    const {call}=await fixture(dir,"arm64",model,user.replace("Inspect as View","Inspect as _"));
    expect(call()).toContain("Pick<Inspect<$a>");
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);

test("the extension macro supplies both the visible trait and the concrete TyCtxt impl",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-compiler-trait-"));
  try{
    const root=realpathSync(resolve(import.meta.dir,"../compiler"));
    const file=join(root,"rustc_hir_analysis/src/check/entry.rs");
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),idx=moduleIndex(root,out,hostCfg(arch,"linux"),new Map(),undefined,
        [],undefined,undefined,new Map([["CFG_RELEASE","test"]]));
      const target=idx.target(file),r=idx.resolver(file,target,()=>undefined,true),ctx=r.recordIndex!();
      const source=`
use rustc_infer::infer::TyCtxtInferExt;
use rustc_middle::ty::TyCtxt;
pub fn builder<'tcx>(tcx: TyCtxt<'tcx>) { let _builder = tcx.infer_ctxt(); }
`;
      const ts=bodyModule(rustTokens(source,true),ctx,r);
      expect(ts).toContain("(tcx satisfies TyCtxtInferExt<$tcx>).infer_ctxt()");
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[file,ts]]));
      const views=await Bun.file(join(out,"rustc_hir_analysis/src/check/@entry.d.ts")).text();
      expect(views).toContain("export interface TyCtxtInferExt<$tcx>");
      expect(views).toContain("infer_ctxt(): InferCtxtBuilder<$tcx>");
      expect(views).toContain("rustc_infer::infer::InferCtxtBuilder");
      expect(auditProbe(dir,target,join(out,"tsconfig.json")).causes).toBe(0);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("a trait declared by the caller remains local when an adjacent module supplies the impl",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-local-trait-"));
  try{
    const base=join(dir,"sample"),out=join(dir,"out"),file=join(base,"src/run.rs");
    await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
    await Bun.write(join(base,"src/lib.rs"),"pub mod model;pub mod run;mod methods;");
    await Bun.write(join(base,"src/model.rs"),"pub struct Entry {pub value:i32}");
    await Bun.write(join(base,"src/methods.rs"),`
      use crate::model::Entry;
      use crate::run::Measure;
      impl Measure for Entry {fn measure(&self)->i32 {self.value}}
    `);
    const source=`
      use crate::model::Entry;
      pub trait Measure {fn measure(&self)->i32;}
      pub fn read(entry:&Entry)->i32 {entry.measure()}
    `;
    await Bun.write(file,source);
    const idx=moduleIndex(base,out,hostCfg("arm64","linux")),target=idx.target(file);
    const r=idx.resolver(file,target,()=>undefined,true);
    const ts=bodyModule(rustTokens(source,true),r.recordIndex!(),r);
    expect(ts).toContain("export interface Measure");
    expect(ts).toContain("(entry satisfies Measure).measure()");
    expect(ts).toContain('import type { Entry } from "./@run";');
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("associated input and output types belong to the selected trait implementation",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-associated-input-"));
  const api=`pub trait Change: Sized {
    type Output;
    type Input;
    fn set(&mut self, item:Self::Input);
    fn get(&self)->&Self::Output;
}
pub struct Cell<T>{pub value:T}
impl<T> Change for Cell<T>{
    type Input=T;
    fn get(&self)->&Self::Output { &self.value }
    type Output=T;
    fn set(&mut self, item:T){self.value=item;}
}`;
  const caller=`use crate::model::{Cell, Change as Put};
pub fn swap(x:&mut Cell<u32>, new:u32)->u32{let old=*x.get(); x.set(new); old}`;
  try{
    for(const arch of ["arm64","x64"]){
      const {idx,out,file,provider,render,call}=await fixture(dir,arch,api,caller);
      const code=render(),ts=call(code);
      expect(ts).toContain('Pick<Put<u32, u32>, "get">');
      expect(ts).toContain('Pick<Put<u32, u32>, "set">');
      const modules=new Map([[file,ts],[provider,code]]);
      for(const [f,s] of modules)await Bun.write(idx.target(f),s);
      await idx.writePaths(modules);
      const config=join(out,"tsconfig.json"),main=join(out,"src/main.ts");
      await Bun.write(main,`import {Cell} from "./model";
import {swap} from "./run";
const c=new Cell({value:11});
if(swap(c,42)!==11||c.get()!==42)throw Error("associated value");`);
      for(const f of modules.keys())expect(auditProbe(dir,idx.target(f),config).causes).toBe(0);
      const built=buildProbe(dir,main,config);
      expect(built.causes,built.log).toBe(0);
      for(const cmd of [[process.execPath,main],[built.probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
      }
    }
    const chained=api.replace("type Output=T;","type Output=Self::Input;");
    const fixture2=await fixture(dir,"arm64",chained,caller);
    expect(fixture2.call(fixture2.render())).toContain('Pick<Put<u32, u32>, "get">');
    for(const bad of [
      api.replace("type Output=T;",""),api.replace("type Input=T;","type Input=i16;"),
      chained.replace("type Input=T;","type Input=Self::Output;"),
      api.replace("type Output=T;","type Output=Self::Output;"),
      api.replace("type Input=T;","type Input=T; type Input=T;"),
    ])expect((await fixture(dir,"arm64",bad,caller)).call).toThrow(SyntaxError);
    expect((await fixture(dir,"arm64",api,caller.replace("new:u32","new:i32"))).call).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

const defaults=`pub struct Counter {pub n:i32}
pub trait Change<T>: Sized {
    type Old;
    fn get(&self)->Self::Old;
    fn set(&mut self, next:T);
    fn replace(&mut self, next:T)->Self::Old {
        let old = self.get();
        self.set(next);
        old
    }
    fn weight(&self)->i32 { 2 }
}
impl Change<i32> for Counter {
    type Old=i32;
    fn get(&self)->Self::Old{ self.n }
    fn set(&mut self, next:i32){ self.n=next; }
    fn weight(&self)->i32 { 3 }
}
pub struct Cell(pub i32);
impl Change<i32> for Cell {
    type Old=i32;
    fn get(&self)->i32 { self.0 }
    fn set(&mut self, next:i32){ self.0=next; }
}
pub fn update(c:&mut Counter,n:i32)->i32 { c.replace(n)*c.weight() }`;
const importedDefaults=`use crate::model::{Cell,Change as Swap};
pub fn update(c:&mut Cell,n:i32)->i32 { c.replace(n)*c.weight() }`;
test("inherited methods dispatch through the actual receiver, including an aliased cross-module call",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-trait-defaults-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {idx,out,file,provider,render,call}=await fixture(dir,arch,defaults,importedDefaults);
      const code=render(),ts=call(code);
      expect(code).toContain("export abstract class Change<T, Old>");
      expect(code).toContain("class Counter extends Change<i32, i32>");
      expect(code.indexOf("class Change")).toBeLessThan(code.indexOf("class Counter"));
      expect(code).toContain("class Cell extends Change<i32, i32>");
      expect(code).toContain("this.set(next)");
      expect(code.match(/replace\(next:/g)).toHaveLength(1);
      expect(ts).toContain('satisfies Pick<Swap<i32, i32>, "replace">');
      const modules=new Map([[file,ts],[provider,code]]);
      for(const [f,s] of modules)await Bun.write(idx.target(f),s);
      await idx.writePaths(modules);
      const config=join(out,"tsconfig.json"),main=join(out,"src/main.ts");
      await Bun.write(main,`import {Counter,Cell,update} from "./model";
import {update as swap} from "./run";
const c=new Counter({n:4}),v=new Cell(5);
console.log(update(c,9),c.get(),swap(v,7),v.get());`);
      for(const f of modules.keys())expect(auditProbe(dir,idx.target(f),config).causes).toBe(0);
      const built=buildProbe(dir,main,config);
      expect(built.causes,built.log).toBe(0);
      for(const cmd of [[process.execPath,main],[built.probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("12 9 10 7\n");
      }
    }
  }finally{rmSync(dir,{force:true,recursive:true});}
},60000);
test("an inherited body cannot omit required slots or write through a shared receiver",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-trait-invalid-defaults-"));
  try{
    for(const bad of [
      defaults.replace("fn get(&self)->Self::Old{ self.n }",""),
      defaults.replace("fn replace(&mut self","fn replace(&self"),
      defaults.replace("self.set(next);","self.set(true);"),
      defaults.replace("fn weight(&self)->i32 { 3 }","fn weight(&mut self)->i32 { 3 }"),
      defaults.replace("pub n:i32","pub n:i32,pub replace:i32"),
      defaults.replace("->i32 { 2 }","->i32 { false }"),
      defaults.replace("c:&mut Counter","c:&Counter"),
    ])expect((await fixture(dir,"arm64",bad)).render,bad).toThrow(SyntaxError);
    expect((await fixture(dir,"arm64",defaults,importedDefaults.replace("c:&mut Cell","c:&Cell"))).call).toThrow();
  }finally{rmSync(dir,{force:true,recursive:true});}
});

test("a cross-module generic argument must provide its actual bound and associated type",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-input-bound-"));
  const source=`use crate::model::{Cell,Change as Policy};
fn operate<T:Policy<i32,Old=i32>>(s:&mut T,n:i32)->T::Old { s.replace(n) }
pub fn run(s:&mut Cell,n:i32)->i32{ operate(s,n) }`;
  try{
    for(const arch of ["arm64","x64"]){
      const {idx,out,file,provider,render,call}=await fixture(dir,arch,defaults,source);
      const code=render(),ts=call(code);
      expect(ts).toContain("operate<T extends Policy<i32, i32>>");
      expect(ts).toContain("s.replace(n)");
      const modules=new Map([[file,ts],[provider,code]]);
      for(const [f,s] of modules)await Bun.write(idx.target(f),s);
      await idx.writePaths(modules);
      const config=join(out,"tsconfig.json"),main=join(out,"src/main.ts");
      await Bun.write(main,`import {Cell} from "./model";
import {run} from "./run";
const c=new Cell(4);
console.log(run(c,8),c.get());`);
      for(const f of modules.keys())expect(auditProbe(dir,idx.target(f),config).causes).toBe(0);
      const built=buildProbe(dir,main,config);
      expect(built.causes,built.log).toBe(0);
      for(const cmd of [[process.execPath,main],[built.probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("4 8\n");
      }
    }
    for(const bad of [
      defaults.replace("impl Change<i32> for Cell","impl Cell"),
      defaults.replace("impl Change<i32> for Cell","impl Change<u32> for Cell"),
      defaults.replace("fn set(&mut self, next:i32){ self.0=next; }",""),
      defaults.replace("fn get(&self)->i32 { self.0 }","fn get(&self)->u32 { self.0 }"),
      defaults+
        " impl Cell { pub fn weight(&self)->i32{1} }",
    ])expect((await fixture(dir,"arm64",bad,source)).call,bad).toThrow(SyntaxError);
    const wrong=source.replace("Old=i32","Old=u32").replace(")->i32{ operate",")->u32{ operate");
    expect((await fixture(dir,"arm64",defaults,wrong)).call).toThrow("wrong associated type");
  }finally{rmSync(dir,{force:true,recursive:true});}
},60000);

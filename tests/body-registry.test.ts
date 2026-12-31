import {expect,test} from "bun:test";
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";
import {collectionLibrary} from "./hash-package";

const device=`
#[derive(Debug)]
pub struct Meter<'a>{serial:&'a str,pub count:u32}
impl<'a> Meter<'a>{
    pub fn new(serial:&'a str)->Self{Self{serial,count:0}}
    pub fn label(&self)->&'a str{self.serial}
    pub fn accepts<S:AsRef<str>>(&self,text:S)->bool{text.as_ref().starts_with("μ")}
    pub fn add(&mut self,n:u32){self.count+=n;}
    pub fn take(self)->u32{self.count}
    fn reset(&mut self){self.count=0;}
    #[cfg(target_arch="aarch64")]
    pub fn native(&self)->bool{true}
}
pub struct Pair<T>{pub left:T,pub right:T}
impl<T> Pair<T>{pub fn first(&self)->&T{&self.left}}
`;
const consumer=`
use bridge::{Meter as Device,Pair};
pub fn measure(v:&mut Device<'_>,amount:u32)->u32{v.add(amount);v.count}
pub fn label<'a>(v:&Device<'a>)->&'a str{v.label()}
pub fn read(v:&Pair<u32>)->u32{*v.first()}
pub fn literal(v:&Device<'_>)->bool{v.accepts("μ")}
pub fn borrowed(v:&Device<'_>,s:&String)->bool{v.accepts(s)}
pub fn owned(v:&Device<'_>,s:String)->bool{v.accepts(s)}
`;
function setup(dir:string,arch:string,contents=device,entry="mod api;pub use api::{Meter,Pair};",source=consumer,lib?:string){
  const app=join(dir,"app"),pkg=join(dir,"bridge"),out=join(dir,arch),file=join(app,"src/lib.rs");
  for(const location of [app,pkg])mkdirSync(join(location,"src"),{recursive:true});
  writeFileSync(join(app,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n[dependencies]\nbridge="1"\n');
  writeFileSync(join(pkg,"Cargo.toml"),'[package]\nname="bridge"\nversion="1.0.0"\nedition="2024"\n');
  writeFileSync(join(pkg,"src/lib.rs"),entry);
  writeFileSync(join(pkg,"src/api.rs"),contents);
  writeFileSync(file,source);
  const index=moduleIndex(app,out,hostCfg(arch,"linux"),new Map(),lib,[pkg]),target=index.target(file);
  const r=index.resolver(file,target,()=>undefined,true);
  return {index,file,out,target,scope:r.recordIndex!().scope,emit:(s=source)=>bodyModule(rustTokens(s,true),r.recordIndex!(),r)};
}

test("registry structs expose public methods supplied by the received instance",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-registry-input-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {file,index,out,target,emit}=setup(dir,arch);
      const code=emit();
      expect(code).toContain("Meter as Device");
      expect(code).toContain("v.add(amount);");
      expect(code).toContain("return v.label();");
      const native=()=>setup(dir,arch).emit(consumer+"pub fn native(v:&Device<'_>)->bool{v.native()}");
      if(arch==="arm64")expect(native()).toContain("return v.native();");
      else expect(native).toThrow(SyntaxError);
      await Bun.write(target,code);
      await index.writePaths(new Map([[file,code]]));
      const contract=await Bun.file(join(out,"src/@lib.d.ts")).text();
      expect(contract).toContain("Meter<$a>");
      expect(contract).toContain("add(x0: u32): void;");
      expect(contract).toContain("first(): T;");
      expect(contract).toContain("accepts(x0: string): bool;");
      expect(contract).not.toMatch(/serial|reset|take|new\(/);
      const main=join(out,"main.ts"),cfg=join(out,"tsconfig.json");
      await Bun.write(main,`import {measure,label,read,literal,borrowed,owned} from "./src/lib";
class Meter {
    count=9;
    label(){return "Σ";}
    add(n:number){this.count+=n;}
    accepts(text:string){return text.startsWith("μ");}
}
class Pair {
    first(){return 42;}
}
const m=new Meter();
console.log(measure(m,5),m.count,label(m),read(new Pair()),literal(m),borrowed(m,"no"),owned(m,"μ2"));`);
      expect(auditProbe(dir,target,cfg).causes).toBe(0);
      const {causes,probe,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const command of [[process.execPath,main],[probe]]){
        const run=Bun.spawnSync(command,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("14 14 Σ 42 true false true\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},45000);

test("a package cannot supply missing constructors, impls, permissions or receiver kinds",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-invalid-registry-"));
  try{
    const {emit}=setup(dir,"arm64");
    for(const bad of [
      "fn bad(v:&Device<'_>){v.add(4);}",
      "fn bad(v:&Device<'_>)->bool{v.accepts(1u32)}",
      "fn bad(v:&Device<'_>)->bool{v.accepts('μ')}",
      "fn bad(v:&Device<'_>)->bool{v.accepts(v)}",
      "fn bad(v:&mut Device<'_>){v.reset();}",
      "fn bad(v:&Device<'_>)->u32{v.take()}",
      "fn bad(v:&Device<'_>)->&str{v.serial}",
      "fn bad(v:&Device<'_>)->u32{v.label()}",
      "fn bad(v:&Device<'_>)->bool{v.missing()}",
      "fn bad()->Device<'static>{Device::new(\"serial\")}",
      "fn bad()->Device<'static>{Device{serial:\"serial\",count:0}}",
    ])expect(()=>emit(consumer+bad)).toThrow(SyntaxError);
    for(const bad of [
      device.replace("pub struct Meter","struct Meter"),
      device.replace("AsRef<str>","AsRef<u32>"),
      device.replace("AsRef<str>","AsRef<String>"),
      "pub trait AsRef<T:?Sized>{}"+device,
      "use unknown::*;"+device.replace("#[derive(Debug)]",""),
      device+"pub struct Meter;",
      device.replace("derive(Debug)","derive(Unverified)"),
      device.replace("pub struct Meter","#[rewrite] pub struct Meter"),
      device.replace("pub fn label","#[rewrite] pub fn label"),
      device.replace("pub fn label","pub(crate) fn label"),
      device.replace("pub fn label","pub unsafe fn label"),
      device.replace("pub fn label","pub fn rename"),
      device.replace("pub fn label(&self)","pub fn label(&mut self)"),
      device.replace("impl<'a> Meter<'a>","impl<'a> Other<'a>"),
      device+"impl<'a> Meter<'a>{pub fn label(&self)->&'a str{self.serial}}",
    ])expect(setup(dir,"arm64",bad).emit).toThrow(SyntaxError);
    expect(setup(dir,"arm64",device,"mod api{"+device+"}pub use api::{Meter,Pair};").emit).toThrow(SyntaxError);
    const untrusted=setup(dir,"arm64");
    const owner=untrusted.scope.find(["Device"])!.owner;
    expect(owner.packageTokens?.()).toContain("Meter");
    owner.registryStruct=undefined;
    expect(untrusted.emit).toThrow("non-local declaration Meter");
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("registry struct defaults resolve in the original scope and keep explicit arguments",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-registry-default-"));
  try{
    const lib=await collectionLibrary(dir,'pub mod hash {mod random; pub use self::random::RandomState;}');
    await Bun.write(join(lib,"std/src/hash/random.rs"),'pub struct RandomState{k0:u64,k1:u64}');
    const model=`use std::hash::RandomState as Storage;
pub struct Pair<T,U=T>{pub left:T,pub right:U}
pub struct Meter<K,V,S=Storage>{pub key:K,pub value:V,hidden:S}
impl<K,V,S> Meter<K,V,S>{pub fn read(&self)->&V{&self.value}}`;
    const rs=`use bridge::{Meter,Pair};
pub fn read(m:&Meter<u32,u16>)->u16{*m.read()}
pub fn direct(m:&Meter<u32,u16,u64>)->u32{m.key}
pub fn second(p:&Pair<u32>)->u32{p.right}
pub fn narrow(p:&Pair<u32,u16>)->u16{p.right}`;
    const create=(arch:string,decl=model,input=rs)=>setup(dir,arch,decl,undefined,input,lib);
    for(const arch of ["arm64","x64"]){
      const {index,file,out,target,emit}=create(arch);
      const code=emit();
      expect(code).toContain("Meter<u32, u16, RandomState>");
      expect(code).toContain("Meter<u32, u16, u64>");
      expect(code).toContain("Pair<u32, u32>");
      expect(code).toContain("Pair<u32, u16>");
      await Bun.write(target,code);
      await index.writePaths(new Map([[file,code]]));
      const main=join(out,"main.ts"),cfg=join(out,"tsconfig.json");
      await Bun.write(main,`import {read,direct,narrow,second} from "./src/lib";
const m={key:7,read(){return 42;}},p={right:23};
console.log(read(m),direct(m),narrow(p),second(p));`);
      const {causes,probe,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("42 7 23 23\n");
      }
    }
    for(const bad of [
      model.replace("S=Storage","S"),model.replace("S=Storage","S=Unknown"),
      model.replace("S=Storage","S=S"),model.replace("S=Storage","S=Storage<u32>"),
      model.replace("U=T","U=V"),model.replace("U=T","U=u16"),model.replace("U=T","U=U"),
      model.replace("K,V,S=Storage","K=u32,V,S=Storage"),
    ])expect(create("arm64",bad).emit,bad).toThrow(SyntaxError);
    const explicit="use bridge::Meter; pub fn only(m:&Meter<u32,u16,u64>)->u32{m.key}";
    expect(create("arm64",model.replace("S=Storage","S=Unknown"),explicit).emit).toThrow(SyntaxError);
    for(const extra of [
      "pub fn bad()->std::hash::RandomState{std::hash::RandomState::default()}",
      "pub fn bad(m:&Meter<u32,u16>)->u64{m.hidden.k0}",
      "pub fn bad(p:&Pair<u32,u16,u8>)->u32{p.left}",
    ])expect(create("arm64",model,rs+extra).emit).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);

import {expect,test} from "bun:test";
import {mkdirSync,mkdtempSync,realpathSync,rmSync,writeFileSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {bodyModule} from "../src/body-emitter";
import {BodyInference} from "../src/body-inference";
import {BodyObligations} from "../src/body-obligations";
import {BodyDeref} from "../src/body-deref";
import {parseBodyType} from "../src/body-type";
import {show,type Variables} from "../src/body-values";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";

const model=`
use std::ops::{Deref as Access, DerefMut as Write};
pub struct Cell<T> { pub value: T, hidden: u32 }
impl<T> Cell<T> {
    pub fn set(&mut self, t:T) { self.value = t; }
    pub fn read(&self) -> &T { &self.value }
    pub fn take(self) -> T { self.value }
}
pub struct Track<T> { pub item: Cell<T>, pub count: u32, pub values: Vec<T> }
pub struct Layer<T> { storage: T }
impl<T> Access for Layer<T> {
    type Target = T;
    #[inline(always)]
    fn deref(&self) -> &Self::Target { &self.storage }
}
impl<T> Write for Layer<T> {
    fn deref_mut(&mut self) -> &mut T { &mut self.storage }
}
pub struct Scope<'a,T> { content: &'a Track<T> }
impl<'a,T> Access for Scope<'a,T> {
    type Target = Track<T>;
    fn deref(&self) -> &Track<T> { self.content }
}
pub struct Thin<'a,T> { content: &'a Track<T> }
impl<'a,T> Access for Thin<'a,T> {
    type Target = &'a Track<T>;
    fn deref(&self) -> &Self::Target { &self.content }
}
pub type Alias<T> = Layer<Track<T>>;
`;
const inputs=`
use crate::model::{Cell as Spot, Layer as Wrapped, Track, Scope, Thin, Alias};
pub fn nested(raw:&Wrapped<Wrapped<Track<u32>>>) -> u32 { raw.count }
pub fn add(raw:&mut Wrapped<Wrapped<Track<u32>>>, amount:u32) -> u32 {
    raw.count += amount;
    raw.item.set(amount);
    raw.item.value + raw.count
}
pub fn borrowed<'q>(raw:&Scope<'q,u32>) -> u32 { raw.item.value }
pub fn thin<'q>(raw:&Thin<'q,u32>) -> u32 { raw.item.value }
pub fn mutate(raw:&mut Alias<u32>, amount:u32) -> u32 {
    let item = &mut raw.item;
    item.set(amount);
    raw.item.value
}
pub fn change(raw:&mut Wrapped<Spot<u32>>, amount:u32) -> u32 {
    raw.set(amount);
    *raw.read()
}
`;
function setup(dir:string,source=inputs,input=model,arch="arm64"){
  const base=join(dir,"sample"),src=join(base,"src"),out=join(dir,"out",arch);
  mkdirSync(src,{recursive:true});
  writeFileSync(join(base,"Cargo.toml"),'[package]\nname="sample"\nversion="0.1.0"\nedition="2024"\n');
  writeFileSync(join(src,"lib.rs"),"pub mod model; pub mod other; pub mod consumer;");
  writeFileSync(join(src,"model.rs"),input);
  writeFileSync(join(src,"other.rs"),"pub struct Cell<T> { pub name: T } pub trait Access {}");
  const file=join(src,"consumer.rs");
  writeFileSync(file,source);
  const index=moduleIndex(base,out,hostCfg(arch,"linux"));
  const resolver=index.resolver(file,index.target(file),()=>undefined,true),ctx=resolver.recordIndex!();
  return {index,out,file,ctx,emit:()=>bodyModule(rustTokens(source,true),ctx,resolver)};
}
test("real shared and mutable forwarding keeps generic contracts and calls each receiver once",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-deref-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {index,out,file,emit}=setup(dir,inputs,model,arch);
      const code=emit();
      expect(code).toContain("raw.deref().deref().count");
      expect(code).toContain("raw.deref_mut().deref_mut().count += amount");
      expect(code).toContain("raw.deref_mut().deref_mut().item.set(amount)");
      expect(code).toContain("raw.deref_mut().set(amount)");
      expect(code).toContain("raw.deref().read()");
      await Bun.write(index.target(file),code);
      await index.writePaths(new Map([[file,code]]));
      const input=await Bun.file(join(out,"src/@consumer.d.ts")).text();
      expect(input).toContain("deref(): T;");
      expect(input).toContain("deref_mut(): T;");
      expect(input).toContain("deref(): Track<T>;");
      expect(input).toContain("deref_mut(): Track<T>;");
      expect(input).not.toMatch(/storage|content|hidden|\$q/);
      const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
      await Bun.write(main,`import {nested,add,borrowed,thin,mutate,change} from "./src/consumer";
class Cell {
    value = 4;
    set(n:number){this.value=n;}
    read(){return this.value;}
}
class Tracker {
    count = 5;
    item = new Cell();
}
class Single {
    reads = 0;
    writes = 0;
    target = new Tracker();
    deref(){this.reads++;return this.target;}
    deref_mut(){this.writes++;return this.target;}
}
class Double {
    reads = 0;
    writes = 0;
    target = new Single();
    deref(){this.reads++;return this.target;}
    deref_mut(){this.writes++;return this.target;}
}
class Direct {
    item = new Cell();
    deref(){return this.item;}
    deref_mut(){return this.item;}
}
const both=new Double();
const raw=both.target;
const direct=new Direct();
console.log(nested(both),add(both,7),borrowed(raw),thin(raw),mutate(raw,8),change(direct,9));
console.log(both.reads,both.writes,raw.reads,raw.writes,raw.target.item.value,direct.item.value);
`);
      expect(auditProbe(dir,index.target(file),cfg).causes).toBe(0);
      const {probe,causes,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const command of [[process.execPath,main],[probe]]){
        const result=Bun.spawnSync(command,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe("5 19 7 7 8 9\n3 2 6 3 8 9\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},45000);
const getter=`use crate::model::{Layer,Cell};
pub fn inspect(raw:&Layer<Cell<u32>>) -> u32 { raw.value }`;
const setter=`use crate::model::{Layer,Cell};
pub fn update(raw:&mut Layer<Cell<u32>>) { raw.value = 8; }`;
test("the declared target, selected field, visibility and canonical trait must all agree",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-deref-proof-"));
  try{
    expect(setup(dir,getter).emit()).toContain("raw.deref().value");
    expect(setup(dir,setter).emit()).toContain("raw.deref_mut().value = 8");
    const cases=[
      [getter,model.replace("use std::ops::{Deref as Access, DerefMut as Write};","use crate::other::Access;")],
      [getter,model.replace("use std::ops::{Deref as Access, DerefMut as Write};","pub trait Access {}")],
      [getter,model.replace("impl<T> Access","impl<T> !Access")],
      [getter,model.replace("type Target = T;","type Target = Cell<T>;")],
      [getter,model.replace("-> &Self::Target","-> &Cell<T>")],
      [getter,model.replace("fn deref(&self)","fn deref(&mut self)")],
      [getter,model.replace("fn deref(&self)","fn deref(&self,extra:u32)")],
      [getter,model.replace("fn deref(&self)","unsafe fn deref(&self)")],
      [getter,model.replace("&self.storage }","&self.unknown }")],
      [getter,model.replace("&self.storage }","&self.storage.clone() }")],
      [getter,model.replace("&self.storage }","{ effect(); &self.storage } }")],
      [getter,model.replace("impl<T> Access","impl<T: Copy> Access")],
      [getter,model.replace("impl<T> Access for Layer<T>","impl Access for Layer<Cell<u32>>")
        .replace("type Target = T;","type Target = Cell<u32>;")],
      [getter,model+"impl<T> Access for Layer<T> { type Target=T; fn deref(&self)->&T { &self.storage } }"],
      [getter,model.replace("pub value: T","value: T")],
      [getter,model.replace("storage: T","value:u32, storage: T")],
      [getter.replace("raw.value","raw.storage.value"),model],
      [getter.replace("raw.value","raw.hidden"),model],
      [getter.replace("raw.value","raw.take()"),model],
      [getter.replace("u32 { raw.value","Cell<u32> { raw.item").replace("Layer<Cell","Layer<crate::model::Track"),model],
      [getter,model+"impl<T> Layer<T> { pub fn deref(&self)->u32 { 0 } }"],
      [setter.replace("&mut Layer","&Layer"),model],
      [setter.replace("raw.value = 8","raw.set(8)"),model.replace("impl<T> Write","impl<T> !Write")],
      [setter,model.replace("impl<T> Write","impl<T> !Write")],
      [setter,model.replace("-> &mut T","-> &T")],
      [setter,model.replace("&mut self.storage","&self.storage")],
      [setter,model.replace("storage: T","storage: T, other: T").replace("&mut self.storage","&mut self.other")],
      [setter,model.replace("impl<T> Write","impl<T: Copy> Write")],
      [setter.replace("raw.value = 8","raw.set(true)"),model],
      [setter.replace("raw.value = 8","raw.set(8)"),model.replace("pub fn set","fn set")],
      [setter.replace("raw.value = 8","raw.set(8)"),model+
        "impl<T> Layer<T> { fn set(&mut self,t:u32){} }"],
    ];
    for(const [i,[source,input]] of cases.entries())expect(setup(dir,source,input).emit,"case "+i).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test("an intervening shared reference blocks mutation, and a cyclic chain cannot resolve an absent member",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-deref-cycle-"));
  try{
    const cyclic=`use std::ops::Deref;
pub struct A<'a>{ b:&'a B<'a> }
pub struct B<'a>{ a:&'a A<'a> }
impl<'a> Deref for A<'a> {type Target=B<'a>; fn deref(&self)->&Self::Target {self.b}}
impl<'a> Deref for B<'a> {type Target=A<'a>; fn deref(&self)->&Self::Target {self.a}}`;
    const raw=`use crate::model::A;pub fn read<'a>(x:&A<'a>)->u32 { x.missing }`;
    expect(setup(dir,raw,cyclic).emit).toThrow(/recursive Deref/);
    expect(setup(dir,raw.replace("x.missing","x.missing()"),cyclic).emit).toThrow(/recursive Deref/);
    const shared=`use crate::model::Thin;
pub fn update<'a>(raw:&mut Thin<'a,u32>) { raw.item.set(8); }`;
    expect(setup(dir,shared).emit).toThrow(SyntaxError);
    expect(setup(dir,shared.replaceAll("Thin","Scope")).emit).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test("distinct nominal targets sharing a name keep distinct generic contracts",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-deref-alias-"));
  try{
    const source=`use crate::model::{Layer as Outer,Cell as Reading};
use crate::other::Cell as Entry;
pub fn sum(raw:&Outer<Reading<u32>>,extra:&Outer<Entry<u32>>)->u32 { raw.value + extra.name }`;
    const {index,file,out,emit}=setup(dir,source);
    const code=emit();
    expect(code).toContain("raw.deref().value + extra.deref().name");
    await Bun.write(index.target(file),code);
    await index.writePaths(new Map([[file,code]]));
    const input=await Bun.file(join(out,"src/@consumer.d.ts")).text();
    expect(input).toContain("interface Cell<T>");
    expect(input).toContain("interface $Cell<T>");
    expect(input).toContain("value: T;");
    expect(input).toContain("name: T;");
    expect(input).toContain("deref(): T;");
    expect(auditProbe(dir,index.target(file),join(out,"tsconfig.json")).causes).toBe(0);
    expect(setup(dir,source.replace("extra.name","extra.value")).emit).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test("verified coercions under private Box and Layer fields stay inside the accessor",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-deref-nested-"));
  try{
    const input=model+`
pub struct Pack<T>(Box<Layer<Cell<T>>>);
impl<T> Access for Pack<T> {
    type Target = Cell<T>;
    fn deref(&self) -> &Self::Target { &self.0 }
}
impl<T> Write for Pack<T> {
    fn deref_mut(&mut self) -> &mut Self::Target { &mut self.0 }
}`;
    const source=`use crate::model::Pack;
pub fn set(raw:&mut Pack<u32>) -> u32 { raw.set(4); raw.value }`;
    const {index,file,out,emit}=setup(dir,source,input);
    const code=emit();
    expect(code).toContain("raw.deref_mut().set(4)");
    expect(code).toContain("raw.deref().value");
    await Bun.write(index.target(file),code);
    await index.writePaths(new Map([[file,code]]));
    const published=await Bun.file(join(out,"src/@consumer.d.ts")).text();
    expect(published).toContain("deref(): Cell<T>;");
    expect(published).toContain("deref_mut(): Cell<T>;");
    expect(published).not.toMatch(/Layer|Box|_0|storage/);
    expect(setup(dir,source,input.replace("impl<T> Write for Layer","impl<T> !Write for Layer")).emit).toThrow(SyntaxError);
    expect(setup(dir,source,input.replace("Box<Layer<Cell<T>>>","Box<Pack<T>>")).emit).toThrow(/recursive Deref/);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test("forwarding preserves the declared lifetime of Target",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-deref-lifetime-"));
  try{
    const input=model+`
pub struct Duo<'a,'b> { x:&'a Cell<u32>, y:&'b Cell<u32> }
impl<'a,'b> Access for Duo<'a,'b> {
    type Target = &'a Cell<u32>;
    fn deref(&self) -> &Self::Target { &self.x }
}`;
    const source=`use crate::model::Duo;
pub fn run<'m,'n>(raw:&Duo<'m,'n>) -> u32 { raw.value }`;
    expect(setup(dir,source,input).emit()).toContain("raw.deref().value");
    expect(setup(dir,source,input.replace("&self.x","&self.y")).emit).toThrow(SyntaxError);
    expect(setup(dir,source,input.replace("Target = &'a Cell","Target = &'b Cell")).emit).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test("compiler receiver chains preserve the original scope, nested type arguments and lifetimes",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-deref-real-"));
  try{
    const root=realpathSync(resolve(import.meta.dir,"../compiler"));
    for(const arch of ["arm64","x64"] as const){
      const index=moduleIndex(root,join(dir,arch),hostCfg(arch,"linux"),new Map(),undefined,[],
        undefined,undefined,new Map([["CFG_RELEASE","test"]]));
      const inspect=(path:string)=>{
        const file=join(root,path),scope=index.resolver(file,index.target(file),()=>undefined,true).recordIndex!().scope;
        const infer=new BodyInference(scope),proof=new BodyObligations(infer),access=new BodyDeref(infer,proof);
        const vars:Variables=new Map(["$a","$t"].map(name=>[name,{name,args:[],region:true,parameter:true}]));
        return {access,read:(s:string)=>infer.resolve(parseBodyType(rustTokens(s)),vars)};
      };
      const checks=inspect("rustc_hir_typeck/src/fn_ctxt/checks.rs");
      const cx=checks.read("FnCallDiagCtxt<'a,'t>"),tcx=checks.access.field(cx,"tcx")!;
      expect(tcx.steps.map(s=>s.receiver.name)).toEqual([
        "FnCallDiagCtxt","ArgMatchingCtxt","ArgsCtxt","CallCtxt","FnCtxt","TypeckRootCtxt"
      ]);
      expect(show(tcx.value.type)).toBe("TyCtxt<$t>");
      const sess=checks.access.field(tcx.value.type,"sess")!.value.type;
      expect(show(sess)).toBe("&Session");
      expect(checks.access.field(sess,"opts")!.value.type.name).toBe("Options");
      expect(show(checks.access.method(sess,"source_map",false)!.value.result)).toBe("&SourceMap");
      const ty=inspect("rustc_middle/src/ty/mod.rs");
      const interned=ty.access.field(ty.read("Ty<'t>"),"0")!.value.type;
      expect(show(interned)).toBe("Interned<$t, WithCachedTypeInfo<TyKind<$t>>>");
      const inner=ty.access.field(interned,"internee")!;
      expect(show(inner.value.type)).toBe("TyKind<$t>");
      expect(inner.steps[0].formal.parameter).toBe(true);
      const mir=inspect("rustc_mir_transform/src/function_item_references.rs");
      expect(()=>mir.access.field(mir.read("Ty<'t>"),"0")).toThrow(/private/);
      expect(()=>mir.access.field(mir.read("TyCtxt<'t>"),"interners")).toThrow(/private/);
      const types=mir.access.field(mir.read("TyCtxt<'t>"),"types")!;
      expect(show(mir.access.field(types.value.type,"bool")!.value.type)).toBe("Ty<$t>");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
test("vector mutation reaches the mutable target, while read-only methods use the shared accessor",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-deref-vector-"));
  try{
    const source=`use crate::model::{Layer,Track};
pub fn extend(raw:&mut Layer<Track<u32>>, n:u32)->usize {
    raw.values.push(n);
    raw.values.reverse();
    raw.values.len()
}`;
    const {index,out,file,emit}=setup(dir,source);
    const code=emit();
    expect(code).toContain("raw.deref_mut().values.push(n)");
    expect(code).toContain("raw.deref_mut().values.reverse()");
    expect(code).toContain("raw.deref().values.length");
    expect(setup(dir,source.replace("&mut Layer","&Layer")).emit).toThrow(SyntaxError);
    expect(setup(dir,source,model.replace("impl<T> Write","impl<T> !Write")).emit).toThrow(SyntaxError);
    await Bun.write(index.target(file),code);
    await index.writePaths(new Map([[file,code]]));
    const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
    await Bun.write(main,`import {extend} from "./src/consumer";
class Layer {
    reads = 0;
    writes = 0;
    target = {values:[7]};
    deref(){this.reads++;return this.target;}
    deref_mut(){this.writes++;return this.target;}
}
const raw=new Layer();
console.log(extend(raw,9),raw.reads,raw.writes,raw.target.values[0]);
`);
    expect(auditProbe(dir,index.target(file),cfg).causes).toBe(0);
    const {probe,causes,log}=buildProbe(dir,main,cfg);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,main],[probe]]){
      const result=Bun.spawnSync(command,{cwd:out});
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString()).toBe("2 1 2 9\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},45000);

const optionalModel=`use std::ops::{Deref,DerefMut};
pub struct Record { pub value:u32 }
impl Record {pub fn set(&mut self,x:u32){self.value=x;}}
pub struct Slot { private:Option<Box<Record>> }
impl Deref for Slot {
    type Target=Record;
    fn deref(&self)->&Record {self.private.as_ref().unwrap()}
}
impl DerefMut for Slot {
    fn deref_mut(&mut self)->&mut Record {self.private.as_mut().unwrap()}
}`;
const optionalCalls=`use crate::model::Slot;
pub fn read(x:&Slot)->u32 {x.value}
pub fn set(x:&mut Slot,v:u32){x.set(v);}
`;
test("Deref through a checked Option keeps the provider's unwrap and never leaks private storage",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-opt-deref-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {emit,index,out,file}=setup(dir,optionalCalls,optionalModel,arch);
      const code=emit();
      expect(code).toContain("x.deref().value");
      expect(code).toContain("x.deref_mut().set(v)");
      await Bun.write(index.target(file),code);
      await index.writePaths(new Map([[file,code]]));
      const input=await Bun.file(join(out,"src/@consumer.d.ts")).text();
      expect(input).not.toContain("private");
      const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
      await Bun.write(main,`import {read,set} from "./src/consumer";
class Item {value=3;set(x:number){this.value=x;}}
const empty=new Error("empty");
class Slot {
  reads=0;writes=0;item:Item|null=new Item();
  deref(){this.reads++;if(!this.item)throw empty;return this.item;}
  deref_mut(){this.writes++;if(!this.item)throw empty;return this.item;}
}
const slot=new Slot();
console.log(read(slot));set(slot,42);console.log(read(slot));
slot.item=null;
try{read(slot);}catch(e){if(e!==empty)throw e;console.log("empty");}
try{set(slot,7);}catch(e){if(e!==empty)throw e;console.log("empty");}
console.log(slot.reads,slot.writes);`);
      const typed=Bun.spawnSync([process.execPath,"check","--no-script","--strict","--no-follow-imports",index.target(file),main],{cwd:out});
      expect(typed.exitCode,typed.stdout.toString()+typed.stderr.toString()).toBe(0);
      const module=auditProbe(dir,index.target(file),cfg),mixed=buildProbe(dir,main,cfg);
      expect(module.causes,module.log).toBe(0);
      expect(mixed.causes,mixed.log).toBe(0);
      for(const cmd of [[process.execPath,main],[mixed.probe]]){
        const r=Bun.spawnSync(cmd,{cwd:out});
        expect(r.exitCode,r.stderr.toString()).toBe(0);
        expect(r.stdout.toString()).toBe("3\n42\nempty\nempty\n3 2\n");
      }
    }
    for(const input of [
      optionalModel.replace("as_mut","as_ref"),optionalModel.replace("as_ref","as_mut"),
      optionalModel.replace("as_mut().unwrap()","take().unwrap()"),
      optionalModel.replace("as_ref().unwrap()","as_ref().unwrap_or_default()"),
      optionalModel.replace("Option<Box<Record>>","Box<Record>"),
      optionalModel.replace("Option<Box<Record>>","Option<Box<u32>>"),
      optionalModel+"pub struct Option<T>{x:T}",
      optionalModel.replace("private:","backup:Option<Box<Record>>,private:").replace("private.as_mut","backup.as_mut")
    ])expect(setup(dir,optionalCalls,input).emit).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);

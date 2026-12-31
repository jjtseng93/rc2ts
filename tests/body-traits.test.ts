import {test,expect} from "bun:test";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {mkdtempSync,realpathSync,rmSync} from "node:fs";
import {hostCfg,rustTokens} from "../src/rust";
import {moduleIndex} from "../src/modules";
import {bodyModule} from "../src/body-emitter";
import {bodyDeclaration} from "../src/body-declarations";
import {StandardBindings} from "../src/body-standard-bindings";
import {variables} from "../src/body-values";
import {auditProbe,buildProbe} from "./native-audit";

const api=`pub trait Container<T> {
    type Item;
    fn get(&self) -> Self::Item;
    fn put(&mut self, item:T) -> Self::Item;
    fn echo<U>(&self, item:U) -> U;
}`;
const implementation=`pub struct Slot { pub n:u32 }
impl Container<u32> for Slot {
    fn get(&self) -> Self::Item { self.n }
    fn put(&mut self, x:u32) -> u32 { self.n=x; self.get() }
    type Item=u32;
    fn echo<V>(&self, y:V) -> V { y }
}
pub fn run(v:&mut Slot,n:u32)->u32 { v.put(n) }`;
const imported="use crate::model::Container;\n";
async function setup(dir:string,source:string,model=api,arch="arm64"){
  const root=join(dir,"app"),out=join(dir,"out",arch),file=join(root,"src/consumer.rs");
  await Bun.write(join(root,"Cargo.toml"),'[package]\nname="app"\nversion="0.1.0"\nedition="2021"');
  await Bun.write(join(root,"src/lib.rs"),"pub mod model; pub mod consumer; pub mod other;");
  await Bun.write(join(root,"src/model.rs"),model);
  await Bun.write(join(root,"src/other.rs"),"pub struct Id{pub n:u32}");
  await Bun.write(file,source);
  const index=moduleIndex(root,out,hostCfg(arch,"linux"));
  const r=index.resolver(file,index.target(file),()=>undefined,true);
  const emit=(code=source)=>bodyModule(rustTokens(code,true),r.recordIndex!(),r);
  return {index,out,file,emit};
}
test("local and imported multi-method implementations agree on the associated output",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-trait-contract-"));
  try{
    const local=api+"\n"+implementation;
    const aliased="use crate::model::Container as Store;\n"+implementation.replace("Container<","Store<");
    for(const arch of ["arm64","x64"])for(const source of [local,aliased]){
      const {index,out,file,emit}=await setup(dir,source,api,arch);
      const ts=emit();
      expect(ts).toContain("export class Slot implements "+(source===local?"Container":"Store")+"<u32, u32>");
      expect(ts).toContain("echo<V>(y: V): V");
      await Bun.write(index.target(file),ts);
      await index.writePaths(new Map([[file,ts]]));
      const definition=source===local?ts:await Bun.file(join(out,"src/@consumer.d.ts")).text();
      expect(definition).toContain("interface Container<T, Item>");
      expect(definition).toContain("get(): Item;");
      expect(definition).toContain("put(item: T): Item;");
      expect(definition).toContain("echo<U>(item: U): U;");
      const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
      await Bun.write(main,`import {Slot,run} from "./src/consumer";
const x=new Slot({n:3});
console.log(x.get(),run(x,8),x.get(),x.echo("ok"));`);
      expect(auditProbe(dir,index.target(file),cfg).causes).toBe(0);
      const {causes,log,probe}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("3 8 8 ok\n");
      }
    }
  }finally{rmSync(dir,{force:true,recursive:true});}
},60000);
test("selected impl signatures must match every declaration, generic binder, borrow and concrete body",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-trait-failures-"));
  try{
    const declarations=[
      api.replace("fn get(&self)","fn get(&mut self)"),
      api.replace("fn get(&self)","fn get(self)"),
      api.replace("item:T","item:u16"),
      api.replace("-> Self::Item;","-> bool;"),
      api.replace("item:U","item:T"),
      api.replace("fn echo<U>","fn echo<U,V>"),
      api.replace("type Item;","type Item; type Other;"),
      api.replace("type Item;","type Item; type Item;"),
      api.replace("fn get","fn missing"),
      api.replace("type Item;","type Item: Clone;"),
      api.replace("pub trait","trait"),
      api.replace("pub trait","pub unsafe trait"),
    ];
    for(const d of declarations)expect((await setup(dir,imported+implementation,d)).emit,d).toThrow(SyntaxError);
    const changes=[
      implementation.replace("type Item=u32;",""),
      implementation.replace("type Item=u32;","type Item=Self::Item;"),
      implementation.replace("type Item=u32;","type Item=u32;type Extra=u32;"),
      implementation.replace("type Item=u32;","type Item=u32;type Item=u32;"),
      implementation.replace("fn put","pub fn put"),
      implementation.replace("fn put","fn extra"),
      implementation.replace("self.n=x","self.n=false"),
      implementation.replace("v:&mut Slot","v:&Slot"),
      implementation.replace("Container<u32>","Container<bool>"),
      implementation.replace("Container<u32>","Container<'static>"),
      implementation.replace("impl Container","impl !Container"),
      implementation.replace("fn echo<V>","fn echo<V:Clone>"),
    ];
    for(const body of changes)expect((await setup(dir,imported+body)).emit,body).toThrow(SyntaxError);
    const ctx=await setup(dir,imported+implementation);
    expect(()=>ctx.emit(imported+implementation.replace("self.n=x","self.n=3"))).toThrow(SyntaxError);
    const consume="pub trait Consume{fn read(self)->u32;} pub struct X(pub u32);"+
      "impl Consume for X{fn read(self)->u32{self.0}} pub fn read(x:&X)->u32{x.read()}";
    expect((await setup(dir,consume)).emit).toThrow("E0507");
    const outOfScope=implementation.replace("impl Container","impl crate::model::Container");
    expect((await setup(dir,outOfScope)).emit).toThrow("trait not in scope");
  }finally{rmSync(dir,{force:true,recursive:true});}
});
test("projection order, nominal type identity and explicit reference lifetimes survive substitution",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-trait-lifetimes-"));
  try{
    const trait=`pub struct Id{pub n:u32}
pub trait Container {
    type Input;
    type Output;
    fn echo<'a,'b>(&self,a:&'a Self::Input,b:&'b Id)->&'a Self::Output;
}`;
    const implementation=`use crate::model::{Id,Container};
pub struct Slot;
impl Container for Slot{
    type Output=Self::Input;
    type Input=Id;
    fn echo<'x,'y>(&self,x:&'x Id,y:&'y Id)->&'x Id{x}
}`;
    const good=(await setup(dir,implementation,trait)).emit();
    expect(good).toContain("implements Container<Id, Id>");
    expect(good).toContain("echo<$x, $y>");
    for(const body of [
      implementation.replace("->&'x Id{x}","->&'y Id{y}"),
      implementation.replace("type Input=Id","type Input=Self::Output"),
      implementation.replace("y:&'y Id","y:&'y crate::other::Id"),
    ])expect((await setup(dir,body,trait)).emit).toThrow(SyntaxError);
  }finally{rmSync(dir,{force:true,recursive:true});}
});
test("compiler canonicalization mode and all four implementations agree on three required methods",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-trait-real-"));
  try{
    const root=realpathSync(resolve(import.meta.dir,"../compiler"));
    const file=join(root,"rustc_infer/src/infer/canonical/canonicalizer.rs");
    for(const arch of ["arm64","x64"] as const){
      const cfg=hostCfg(arch,"linux");
      const index=moduleIndex(root,join(dir,arch),cfg,new Map(),undefined,[],
        undefined,undefined,new Map([["CFG_RELEASE","test"]]));
      const ctx=index.resolver(file,index.target(file),()=>undefined,true).recordIndex!();
      const {items,implementations}=ctx.scope.source();
      const local=[...items.values()].filter(x=>["trait","struct","enum","type"].includes(x.row[x.start]))
        .map(item=>bodyDeclaration(item));
      const space=new StandardBindings(ctx,[],cfg);
      for(const d of local)
        if(d.kind==="trait"||d.kind==="struct"||d.kind==="enum"||d.kind==="type")space.local.set(d.name,d);
      const mode=space.local.get("CanonicalizeMode");
      if(mode?.kind!=="trait")throw SyntaxError("missing trait");
      const ts=space.traits.declaration(mode);
      const required=["canonicalize_free_region","any","preserve_universes"];
      for(const name of required)expect(ts).toContain(name);
      const found:string[]=[];
      for(const row of implementations.filter(x=>x.row[x.start+1]===mode.name)){
        const d=bodyDeclaration(row);
        if(d.kind!=="impl")throw SyntaxError("missing impl");
        const vars=variables(d),on=space.resolve(d.self,vars);
        vars.set("Self",on);
        expect(space.traits.members(d,on,vars)?.map(m=>m.name).sort()).toEqual([...required].sort());
        found.push(on.name);
      }
      expect(found).toEqual(["CanonicalizeQueryResponse","CanonicalizeUserTypeAnnotation",
        "CanonicalizeAllFreeRegions","CanonicalizeFreeRegionsOtherThanStatic"]);
    }
  }finally{rmSync(dir,{force:true,recursive:true});}
},60000);

test("a concrete Self return belongs to the selected impl, even when a trait shadows Clone",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-trait-self-"));
  try{
    const trait="pub trait Clone { fn clone(&self)->Self; fn equals(&self,other:&Self)->bool; }";
    const body=`pub struct Slot(pub i32);
impl Clone for Slot{
    fn clone(&self)->Self{ Self(self.0) }
    fn equals(&self,other:&Self)->bool{ self.0==other.0 }
}`;
    for(const rs of [trait+"\n"+body,"use crate::model::Clone;\n"+body]){
      const {index,out,file,emit}=await setup(dir,rs,trait);
      const ts=emit(),path=index.target(file);
      expect(ts).toContain("implements Clone<Slot>");
      await Bun.write(path,ts);
      await index.writePaths(new Map([[file,ts]]));
      const config=join(out,"tsconfig.json"),main=join(out,"main.ts");
      await Bun.write(main,`import {Slot} from "./src/consumer";
const first=new Slot(12),second=first.clone();
console.log(first.equals(second),first!==second,second._0);`);
      const audit=auditProbe(dir,path,config);
      expect(audit.causes,audit.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,main,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("true true 12\n");
      }
    }
  }finally{rmSync(dir,{force:true,recursive:true});}
},60000);

test("a verified trait on a sibling's type retains imported names and independent methods",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-other-trait-"));
  const methods=`use crate::other::Id;
impl Store<u32> for Id {
    type Item=u32;
    fn get(&self) -> Self::Item { self.n }
    fn put(&mut self, next:u32) -> Self::Item { self.n=next; self.n }
    fn echo<V>(&self, text:V) -> V { text }
}`;
  const source="use crate::model::Container as Store;\n"+methods;
  try{
    for(const arch of ["arm64","x64"])for(const local of [false,true]){
      const rs=local?api.replace("Container","Store")+"\n"+methods:source;
      const {index,out,file,emit}=await setup(dir,rs,api,arch);
      const ts=emit(),name=local?"implStoreForId":"implContainerForId";
      expect(ts).toContain("export const "+name+" = {");
      expect(ts).toContain("get(this: Id & Store<u32, u32>): u32");
      expect(ts).toContain("echo<V>(this: Id & Store<u32, u32>, text: V): V");
      expect(ts).not.toContain("prototype");
      await Bun.write(index.target(file),ts);
      await index.writePaths(new Map([[file,ts]]));
      const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
      await Bun.write(main,`import {${name}} from "./src/consumer";
const x={n:3,...${name}};
console.log(x.get(),x.put(19),x.get(),x.echo("蟹🦀"));`);
      const self=auditProbe(dir,index.target(file),cfg);
      expect(self.causes,self.log).toBe(0);
      const {causes,log,probe}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("3 19 19 蟹🦀\n");
      }
    }
    for(const bad of [
      source.replace("type Item=u32;",""),source.replace("type Item=u32;","type Item=i32;"),
      source.replace("fn get(&self)","fn get(&mut self)"),
      source.replace("Store<u32>","Store<u16>"),
      source.replace("self.n=next","self.n=true"),
      source+methods.slice(methods.indexOf("impl")),
    ])expect((await setup(dir,bad)).emit).toThrow(SyntaxError);
    expect((await setup(dir,source)).emit.bind(null,source.replace("self.n=next","self.n=2"))).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("marker supertraits are checked against the nominal receiver before projection",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-sized-"));
  const model=`pub trait Read: Sized + 'static {fn read(&self)->u32;}`;
  const source=`use crate::model::Read;
pub struct Entry { pub n:u32 }
impl Read for Entry { fn read(&self)->u32 {self.n} }
pub fn value(e:&Entry)->u32 {e.read()}`;
  try{
    for(const arch of ["arm64","x64"]){
      const {index,out,file,emit}=await setup(dir,source,model,arch);
      const code=emit();
      expect(code).toContain("class Entry implements Read");
      await Bun.write(index.target(file),code);
      await index.writePaths(new Map([[file,code]]));
      const config=join(out,"tsconfig.json"),main=join(out,"main.ts");
      await Bun.write(main,`import {Entry,value} from "./src/consumer";
if(value(new Entry({n:11}))!==11)throw Error("read");`);
      const {probe,causes,log}=buildProbe(dir,main,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
      }
    }
    for(const bad of ["pub trait Sized{} "+model,model.replace("Sized","?Sized"),
      model.replace("Sized","Sized<u32>"),model.replace("Sized","Other")])
      expect((await setup(dir,source,bad)).emit).toThrow(SyntaxError);
    const tail=source.replace("pub n:u32","pub n:u32,pub tail:[u8]");
    expect((await setup(dir,tail,model)).emit).toThrow("unsized receiver");
    const region=tail.replace("tail:[u8]","tail:&'a [u8]").replace("Entry { pub","Entry<'a> { pub")
      .replace("impl Read for Entry","impl<'a> Read for Entry<'a>").replace("e:&Entry","e:&Entry<'_>");
    expect((await setup(dir,region,model)).emit).toThrow("non-static receiver");
    expect((await setup(dir,region,model.replace(" + 'static",""))).emit()).toContain("read()");
  }finally{rmSync(dir,{force:true,recursive:true});}
},90000);

test("named bounds retain their method calls and verify arguments at local and forwarding sites",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-generic-contract-"));
  const body=`pub struct Slot {pub n:i32}
impl Container<i32> for Slot {
    type Item=i32;
    fn get(&self)->i32 {self.n}
    fn put(&mut self, x:i32)->i32{self.n=x;self.get()}
    fn echo<V>(&self, x:V)->V{x}
}
fn apply<T:Container<i32,Item=i32>>(state:&mut T,n:i32)->T::Item{
    let old=state.get();
    state.put(n);
    state.echo(old)
}
pub fn forward<U>(s:&mut U,n:i32)->i32 where U:Container<i32,Item=i32>{apply(s,n)}
pub fn run(slot:&mut Slot,n:i32)->i32{forward(slot,n)}
`;
  try{
    for(const arch of ["arm64","x64"])for(const pre of [api,imported]){
      const source=pre+"\n"+body;
      const {index,out,file,emit}=await setup(dir,source,api,arch);
      const ts=emit();
      expect(ts).toContain("apply<T extends Container<i32, i32>>");
      expect(ts).toContain("state.put(n)");
      expect(ts).toContain("state.echo(old)");
      expect(ts).toContain("forward<U extends Container<i32, i32>>");
      await Bun.write(index.target(file),ts);
      await index.writePaths(new Map([[file,ts]]));
      const config=join(out,"tsconfig.json"),main=join(out,"main.ts");
      await Bun.write(main,`import {Slot,run} from "./src/consumer";
const state=new Slot({n:3});
console.log(run(state,8),state.get(),run(state,4),state.get());`);
      const audit=auditProbe(dir,index.target(file),config);
      expect(audit.causes,audit.log).toBe(0);
      const built=buildProbe(dir,main,config);
      expect(built.causes,built.log).toBe(0);
      for(const command of [[process.execPath,main],[built.probe]]){
        const r=Bun.spawnSync(command,{cwd:out});
        expect(r.exitCode,r.stderr.toString()).toBe(0);
        expect(r.stdout.toString()).toBe("3 8 8 4\n");
      }
    }
    for(const source of [
      body.replace("state:&mut T","state:&T"),
      body.replace("state.put(n)","state.put(true)"),
      body.replace("state.echo(old)","state.absent(old)"),
      body.replace("U:Container<i32,Item=i32>","U:Container<u32,Item=i32>"),
      body.replace("U:Container<i32,Item=i32>","U:Container<i32,Item=bool>"),
      body.replace("U:Container<i32,Item=i32>","U:Container<i32,Item=i32,Item=i32>"),
      body.replace("U:Container<i32,Item=i32>","U:Container<i32,Output=i32>"),
      body.replace("impl Container<i32> for Slot","impl Slot").replace("type Item=i32;",""),
      body.replace("impl Container<i32> for Slot","impl Other<i32> for Slot")+api.replace("Container","Other"),
    ])expect((await setup(dir,api+"\n"+source)).emit,source).toThrow(SyntaxError);
  }finally{rmSync(dir,{force:true,recursive:true});}
},120000);

test("a trait-only lifetime belongs to each method on the existing receiver",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-trait-region-"));
  const model=`pub struct Context<'tcx> {pub label:&'tcx str}
pub trait Render<'tcx> {fn display(&self,cx:&Context<'tcx>)->&'tcx str;}
pub struct Outer {pub ready:bool}`;
  const source=`use crate::model::{Context,Render,Outer};
pub struct Visitor;
impl<'ctx> Render<'ctx> for Visitor {
    fn display(&self, cx:&Context<'ctx>)->&'ctx str {cx.label}
}
pub fn run<'a>(v:&Visitor, cx:&Context<'a>)->&'a str {v.display(cx)}
impl<'ctx> Render<'ctx> for Outer {
    fn display(&self, cx:&Context<'ctx>)->&'ctx str {
        if self.ready {cx.label} else {""}
    }
}`;
  try{
    for(const arch of ["arm64","x64"]){
      const {index,file,out,emit}=await setup(dir,source,model,arch),ts=emit();
      expect(ts).toContain("export class Visitor {");
      expect(ts).toContain("display<$ctx>(this: Visitor & Render<$ctx>, cx: Context<$ctx>)");
      await Bun.write(index.target(file),ts);
      await index.writePaths(new Map([[file,ts]]));
      const main=join(out,"main.ts"),cfg=join(out,"tsconfig.json");
      await Bun.write(main,`import {Visitor,run,implRenderForOuter} from "./src/consumer";
const v=new Visitor();
const outer={ready:true,...implRenderForOuter};
console.log(v.display<"one">({label:"樹"}),v.display<"two">({label:"🌲"}),run(v,{label:"🌳"}),outer.display({label:"竹"}));`);
      const audit=auditProbe(dir,index.target(file),cfg);
      expect(audit.causes,audit.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const r=Bun.spawnSync(cmd,{cwd:out});
        expect(r.exitCode,r.stderr.toString()).toBe(0);
        expect(r.stdout.toString()).toBe("樹 🌲 🌳 竹\n");
      }
    }
    for(const change of [
      source.replace("Render<'ctx>","Render<'static>"),
      source.replace("Render<'ctx>","Render<'ctx,'ctx>"),
      source.replace("impl<'ctx>","impl<'ctx,'x>"),
      source.replace("fn display(","fn display<'ctx>("),
      source.replace("cx:&Context<'ctx>","cx:&Context<'static>"),
      source.replace("cx.label","cx.missing"),
    ])expect((await setup(dir,change,model)).emit,change).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("an independently elided input can implement an explicitly shared lifetime without weakening results",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-trait-elision-"));
  const model=`pub struct Frame<'a> {pub n:u32, pub label:&'a str}
pub trait Inspect<'x> {
    fn lookup(&self, arg:&'x Frame<'x>)->u32;
    fn merge<'a>(&self, left:&Frame<'a>, right:&Frame<'a>)->u32;
}`;
  const source=`use crate::model::{Frame,Inspect};
pub struct Read;
impl<'q> Inspect<'q> for Read {
    fn lookup(&self,arg:&Frame<'_>)->u32 {arg.n}
    fn merge(&self,left:&Frame<'_>,right:&Frame<'_>)->u32 {left.n+right.n}
}`;
  try{
    const {index,file,out,emit}=await setup(dir,source,model),ts=emit();
    expect(ts).toContain("merge<$q, $in0, $in1>");
    await Bun.write(index.target(file),ts);
    await index.writePaths(new Map([[file,ts]]));
    const main=join(out,"main.ts"),cfg=join(out,"tsconfig.json");
    await Bun.write(main,`import {Read} from "./src/consumer";
const r=new Read(),left={n:3},right={n:4};
console.log(r.lookup(left),r.merge(left,right));`);
    const audit=auditProbe(dir,index.target(file),cfg);
    expect(audit.causes,audit.log).toBe(0);
    const {probe,causes,log}=buildProbe(dir,main,cfg);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,main],[probe]]){
      const r=Bun.spawnSync(cmd,{cwd:out});
      expect(r.exitCode,r.stderr.toString()).toBe(0);
      expect(r.stdout.toString()).toBe("3 7\n");
    }
    for(const bad of [
      source.replace("arg:&Frame<'_>","arg:&'static Frame<'static>"),
      source.replace("left:&Frame<'_>","left:&Frame<'q>"),
      source.replace("right:&Frame<'_>","right:&mut Frame<'_>"),
      source.replace("right:&Frame<'_>","right:&Frame<'static>"),
    ])expect((await setup(dir,bad,model)).emit,bad).toThrow(SyntaxError);
    const output=model.replace("->u32;","->&'x str;");
    const wrong=source.replace("->u32 {arg.n}","->&str {arg.label}");
    expect((await setup(dir,wrong,output)).emit).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("payload enums implement checked trait methods on all variants and preserve the associated output",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-trait-enum-"));
  const model=`pub struct Label<'s> {pub text:&'s str}
pub trait Show<'s> {type Text; fn show(&self,label:&Label<'s>)->Self::Text;}
pub trait SizedValue {fn value(&self)->u32;}
pub enum Other {None,Number(u32)}`;
  const source=`use crate::model::{Show,SizedValue,Label,Other};
pub enum Choice {Empty,Item(u32),Point {value_at:u32}}
impl SizedValue for Choice {
    fn value(&self)->u32 {
        match self {Choice::Empty=>0,Choice::Item(x)=>*x,Choice::Point{value_at}=>*value_at}
    }
}
impl<'ctx> Show<'ctx> for Choice {
    type Text=&'ctx str;
    fn show(&self, label:&Label<'ctx>)->Self::Text {label.text}
}
pub fn get<T:SizedValue>(x:&T)->u32 {x.value()}
pub fn read(x:&Choice)->u32 {get(x)}
pub fn show_generic<'s,T:Show<'s,Text=&'s str>>(x:&T,y:&Label<'s>)->&'s str {x.show(y)}
pub fn text<'a>(x:&Choice,y:&Label<'a>)->&'a str {show_generic(x,y)}
impl SizedValue for Other {
    fn value(&self)->u32 {match self {Other::None=>0,Other::Number(x)=>*x}}
}`;
  try{
    for(const arch of ["arm64","x64"]){
      const {index,out,file,emit}=await setup(dir,source,model,arch),ts=emit();
      expect(ts).toContain("class $Choice implements SizedValue");
      expect(ts).toContain("this: Choice & Show<$ctx, str>");
      expect(ts).toContain("implSizedValueForOther");
      await Bun.write(index.target(file),ts);
      await index.writePaths(new Map([[file,ts]]));
      const main=join(out,"main.ts"),cfg=join(out,"tsconfig.json");
      await Bun.write(main,`import {Choice,read,text,implSizedValueForOther} from "./src/consumer";
const p=Choice.Point({value_at:9}),other={tag:"Number" as const,_0:42,...implSizedValueForOther};
console.log(Choice.Empty.value(),read(Choice.Item(7)),p.value(),p.show({text:"字🐆"}),other.value(),text(p,{text:"樹"}));`);
      const audit=auditProbe(dir,index.target(file),cfg);
      expect(audit.causes,audit.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const r=Bun.spawnSync(cmd,{cwd:out});
        expect(r.exitCode,r.stderr.toString()).toBe(0);
        expect(r.stdout.toString()).toBe("0 7 9 字🐆 42 樹\n");
      }
    }
    for(const change of [
      source.replace("type Text=&'ctx str","type Text=u32"),
      source.replace("Text=&'s str","Text=u32").replace(">&'s str {x.show(y)}",">u32 {x.show(y)}"),
      source.replace("=>*x","=>false"),
      source.replace("fn value(&self)","fn value(&mut self)"),
      source.replace("Choice::Empty","Choice::Other"),
      "use crate::model::SizedValue;pub enum Choice{A,B} impl SizedValue for Choice{fn value(&self)->u32{0}}",
      source.replace("Item(u32)","Item {value:u32}").replace("Item(x)","Item{value:x}"),
    ])expect((await setup(dir,change,model)).emit,change).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("method-scoped trait regions cannot capture identically named struct regions",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-disjoint-impl-"));
  const model=`pub struct Label<'s> {pub text:&'s str}
pub trait Render<'s> {fn render(&self,label:&Label<'s>)->&'s str;}`;
  const source=`use crate::model::{Label,Render};
pub struct Entry<'a> {pub own:Label<'a>}
impl<'a,'b> Render<'a> for Entry<'b> {
    fn render(&self, label:&Label<'a>)->&'a str {label.text}
}
pub fn run<'x,'y>(entry:&Entry<'x>,ext:&Label<'y>)->&'y str {entry.render(ext)}`;
  try{
    for(const input of [source,source.replace("impl<'a,'b>","impl<'a>").replace("Entry<'b>","Entry<'_>")]){
      const {index,out,file,emit}=await setup(dir,input,model),ts=emit();
      expect(ts).toContain("render<$impl$a>(this: Entry<$a> & Render<$impl$a>, label: Label<$impl$a>)");
      await Bun.write(index.target(file),ts);
      await index.writePaths(new Map([[file,ts]]));
      const main=join(out,"main.ts"),cfg=join(out,"tsconfig.json");
      await Bun.write(main,`import {Entry,run} from "./src/consumer";
const entry=new Entry<"internal">({own:{text:"自有"}});
console.log(entry.own.text,entry.render<"external">({text:"傳入🌾"}),run(entry,{text:"傳回"}));`);
      const {probe,causes,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const r=Bun.spawnSync(cmd,{cwd:out});
        expect(r.exitCode,r.stderr.toString()).toBe(0);
        expect(r.stdout.toString()).toBe("自有 傳入🌾 傳回\n");
      }
    }
    for(const bad of [
      source.replace("label:&Label<'a>","label:&Label<'b>"),
      source.replace("->&'a str","->&'b str"),
      source.replace("impl<'a,'b>","impl<'a,'a>"),
      source.replace("Entry<'b>","Entry<'a>"),
    ])expect((await setup(dir,bad,model)).emit,bad).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);

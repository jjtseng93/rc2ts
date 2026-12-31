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
  return {index,file,helper,out,code,run:(provider:string|undefined,types?:string)=>
    render(file,rust,dep=>dep===helper?provider:dep===rs("model")?types:undefined)};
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

const tagged=`
pub enum Event<T> { Empty, Payload(T), Point { x: T, y: T } }
pub enum Other<T> { Empty, Payload(T), Point { x: T, y: T } }
`;
const input=`
use crate::model::Event as Signal;
use crate::model::Event::Payload as Value;
pub fn value_of(signal: &Signal<i32>, alternative: i32) -> i32 {
    match signal {
        Signal::Empty => alternative,
        Value(v) => *v,
        Signal::Point { x, y } => *x + *y,
    }
}
`;

test("an imported variant retains its owner, field references and actual parameter types",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-variants-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {index,file,out,run}=await setup(dir,input,tagged,arch);
      const ts=run(undefined);
      const local=input.replace("use crate::model::Event::Payload as Value;","")
        .replace("match signal","use crate::model::Event::{Empty, Payload as Value, Point}; match signal")
        .replace("Signal::Empty","Empty").replace("Signal::Point","Point");
      const scoped=await setup(dir,local,tagged,arch);
      expect(scoped.run(undefined)).toBe(ts);
      const other=await setup(dir,local.replace("model::Event::{","model::Other::{"),tagged,arch);
      expect(()=>other.run(undefined)).toThrow(SyntaxError);
      expect(ts).toContain("switch (signal.tag)");
      expect(ts).toContain("signal._0");
      expect(ts).toContain("return x + y");
      await Bun.write(index.target(file),ts);
      await index.writePaths(new Map([[file,ts]]));
      const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
      const view=await Bun.file(join(out,"src/@consumer.d.ts")).text();
      expect(view).toContain('tag: "Payload"; _0: T;');
      expect(view).toContain('tag: "Point"; x: T; y: T;');
      expect(view).not.toContain("Other");
      await Bun.write(main,`import {value_of} from "./src/consumer";
console.log(value_of({tag:"Empty"},42),value_of({tag:"Payload",_0:13},42),value_of({tag:"Point",x:14,y:15},42));
`);
      const {probe,causes,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const r=Bun.spawnSync(cmd,{cwd:out});
        expect(r.exitCode,r.stderr.toString()).toBe(0);
        expect(r.stdout.toString()).toBe("42 13 29\n");
      }
    }
    for(const source of [
      input.replace("Event::Payload","Other::Payload"),
      input.replace("Signal::Empty","Other::Empty"),
      input.replace("Signal::Point","Signal::Unknown"),
      input.replace("x, y","x, z"),
      input.replace("Value(v)","Value(v,w)"),
    ]){
      const {run}=await setup(dir,source,tagged);
      expect(()=>run(undefined)).toThrow(SyntaxError);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},45000);

test("a glob resolves unit cases through the verified numeric provider",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-glob-variants-"));
  try{
    const source=`use crate::model::*;
pub fn describe(value: Direction) -> i32 {
    match value {
        Direction::Left => 1,
        Direction::Center => 2,
        Direction::Right => 3,
    }
}`;
    const model="pub enum Direction { Left, Center, Right }";
    const {index,file,out,run}=await setup(dir,source,model);
    const ts=run(undefined);
    expect(ts).toContain("import { Direction }");
    expect(ts).toContain("case Direction.Center:");
    await Bun.write(index.target(file),ts);
    await index.writePaths(new Map([[file,ts]]));
    const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
    await Bun.write(main,`import {describe} from "./src/consumer";
console.log(describe(2),describe(0),describe(1));
`);
    const {probe,causes,log}=buildProbe(dir,main,cfg);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,main],[probe]]){
      const r=Bun.spawnSync(cmd,{cwd:out});
      expect(r.exitCode,r.stderr.toString()).toBe(0);
      expect(r.stdout.toString()).toBe("3 1 2\n");
    }
    for(const bad of [model.replace("pub ",""),model.replace("Left","Wrong"),model.replace("Left","Left(i32)")]){
      const {run}=await setup(dir,source,bad);
      expect(()=>run(undefined)).toThrow(SyntaxError);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},45000);

test("module aliases retain qualified reads, ordered type imports and executable namespace calls",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-body-modules-"));
  try{
    const program=`use crate::model::{self as readings, Counter};
use crate::common as math;
pub fn filter_sample(sample: &readings::Reading<i32>, meter: &Counter, minimum: usize) -> bool {
    let selected = *sample.selected();
    meter.above(minimum) && math::in_range(selected, 0, sample.observed)
}`;
    for(const arch of ["arm64","x64"]){
      const {index,file,helper,out,code,run}=await setup(dir,program,models,arch);
      expect(()=>run(undefined)).toThrow(SyntaxError);
      expect(()=>run("export function unrelated(){}")).toThrow(SyntaxError);
      for(const provider of [
        'export const in_range=true;',
        'export function in_range(): bool {return true;}',
        code.replace("in_range(","in_range<$wrong>("),
        'export function in_range(a:i32,b:i32,c:i32): bool {}',
      ])expect(()=>run(provider),provider).toThrow(SyntaxError);
      expect(()=>run(code,"export interface Reading { observed:number; }")).toThrow(SyntaxError);
      expect(()=>run(code,"export const x=`export interface Reading<T> {`;")).toThrow(SyntaxError);
      const ts=run(code);
      expect(run(code,"export interface Reading<T> { observed:T; selected():T; }")).toEqual(ts);
      expect(ts).toContain('import type { model as readings, Counter } from "./@consumer";');
      expect(ts).toContain('import * as math from "sample/common";');
      expect(ts).toContain("sample: readings.Reading<i32>");
      expect(ts).toContain("math.in_range(selected, 0, sample.observed)");
      await Bun.write(index.target(file),ts);
      await Bun.write(index.target(helper),code);
      await index.writePaths(new Map([[file,ts],[helper,code]]));
      const view=await Bun.file(join(out,"src/@consumer.d.ts")).text();
      expect(view).toContain("export namespace model");
      expect(view).toContain("export { Reading };");
      expect(view).not.toContain("private:");
      const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
      await Bun.write(main,`import {filter_sample} from "./src/consumer";
const sample = { observed: 4, selected() { return 3; } };
const meter = { above(n:number) { return 7>n; } };
console.log(filter_sample(sample,meter,1),filter_sample(sample,meter,8));
sample.observed = 2;
console.log(filter_sample(sample,meter,3));
`);
      const audit=auditProbe(dir,index.target(file),cfg);
      expect(audit.causes,audit.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("true false\nfalse\n");
      }
    }
    for(const source of [
      program.replace("math::in_range","readings::in_range"),
      program.replace("readings::Reading","math::Reading"),
      program.replace("crate::common as","crate::missing as"),
      program.replace("self as readings","self as math"),
      program.replace("sample.observed","sample.private"),
    ]){
      const {code,run}=await setup(dir,source);
      expect(()=>run(code)).toThrow(SyntaxError);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("out-of-line inherent methods keep their original module, receiver and lifetime",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-external-impl-"));
  try{
    const model=`pub struct Window<'a,T> {
    pub total: i32, pub minimum: i32, pub item: &'a T, hidden: bool
}`;
    const program=`use crate::model::Window;
impl<'cx,T> Window<'cx,T> {
    /// 是否已達下限 📦
    pub fn reached_minimum(&self) -> bool { self.total >= self.minimum }
    pub fn increase_until_full(&mut self, amount: i32) -> bool {
        if self.reached_minimum() { return false; }
        self.total += amount;
        true
    }
}
impl<'q,T> Window<'q,T> {
    pub fn selected_value(&self) -> &'q T { self.item }
}`;
    for(const arch of ["arm64","x64"]){
      const {index,file,out,run}=await setup(dir,program,model,arch);
      const ts=run(undefined);
      expect(ts).toContain("export const implWindow = {");
      expect(ts).toContain("increase_until_full<$cx, T>(this: Window<$cx, T>, amount: i32)");
      expect(ts).toContain("selected_value<$q, T>(this: Window<$q, T>)");
      expect(ts).toContain("this.reached_minimum()");
      expect(ts).not.toContain("prototype");
      expect(ts).not.toContain("hidden");
      await Bun.write(index.target(file),ts);
      await index.writePaths(new Map([[file,ts]]));
      const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
      const view=await Bun.file(join(out,"src/@consumer.d.ts")).text();
      expect(view).toContain("reached_minimum(): bool;");
      expect(view).toContain("item: T;");
      expect(view).not.toContain("hidden:");
      await Bun.write(main,`import {implWindow} from "./src/consumer";
const state = {total:1, minimum:5, item:"🦀", ...implWindow};
const w=state;
console.log(w.reached_minimum(),w.increase_until_full(5),state.total);
console.log(w.reached_minimum(),w.increase_until_full(1),w.total,w.selected_value());`);
      const audit=auditProbe(dir,index.target(file),cfg);
      expect(audit.causes,audit.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("false true 6\ntrue false 6 🦀\n");
      }
    }
    for(const src of [
      program.replace("self.total +=","self.hidden +="),
      program.replace("&mut self","&self"),
      program.replace("selected_value","reached_minimum"),
      program.replace("Window<'cx,T>","Window<'cx,i32>"),
      program.replace("self.reached_minimum()","self.unresolved()"),
    ]){
      const {run}=await setup(dir,src,model);
      expect(()=>run(undefined)).toThrow(SyntaxError);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("aliases expose only the selected enum and specialize payload fields in their defining module",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-aliased-enum-"));
  const model=tagged+`
    pub type Local<A> = Event<A>;
    pub type Measurement = Local<i32>;
    pub use self::Event::Point as Reading;
  `;
  const source=`
    use crate::model::{self as events, Measurement as Sample};
    pub fn measured(sample:&Sample, fallback:i32)->i32 {
        match sample {
            Sample::Empty => fallback,
            events::Event::Payload(v) => *v,
            events::Reading{x,y} => *x + *y,
        }
    }
  `;
  try{
    for(const arch of ["arm64","x64"]){
      const {index,file,out,run}=await setup(dir,source,model,arch);
      const ts=run(undefined);
      expect(ts).toContain("sample: Sample");
      expect(ts).toContain("switch (sample.tag)");
      await Bun.write(index.target(file),ts);
      await index.writePaths(new Map([[file,ts]]));
      const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
      const view=await Bun.file(join(out,"src/@consumer.d.ts")).text();
      expect(view).toContain('tag: "Payload"; _0: i32;');
      expect(view).toContain('tag: "Point"; x: i32; y: i32;');
      await Bun.write(main,`import {measured} from "./src/consumer";
console.log(measured({tag:"Empty"},5),measured({tag:"Payload",_0:4},5),measured({tag:"Point",x:-2,y:3},5));`);
      const audit=auditProbe(dir,index.target(file),cfg);
      expect(audit.causes,audit.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const r=Bun.spawnSync(cmd,{cwd:out});
        expect(r.exitCode,r.stderr.toString()).toBe(0);
        expect(r.stdout.toString()).toBe("5 4 1\n");
      }
    }
    for(const [rust,defs] of [
      [source,model.replace("Local<i32>","Local<bool>")],
      [source,model.replace("Local<i32>","Measurement")],
      [source,model.replace("Event::Point","Other::Point")],
      [source.replace("events::Event","events::Other"),model],
      [source.replace("Sample::Empty","Sample::NotThere"),model],
      [source.replace("Payload(v)","Payload(v,other)"),model],
    ]){
      const {run}=await setup(dir,rust,defs);
      expect(()=>run(undefined)).toThrow(SyntaxError);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},45000);

test("anonymous impl regions bind individual slots on a local class and across modules",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-impl-regions-"));
  const model=`pub struct Window<'a,'b,T> {pub first:&'a T,pub second:&'b T,pub n:i32}`;
  const methods=`impl<'q,T> Window<'_, 'q,T> {
    pub fn selected(&self)->&'q T { self.second }
}
impl<T> Window<'_, '_,T> {
    pub fn positive(&self)->bool { self.n>0 }
    pub fn available(&self)->bool { self.positive() }
}`;
  const use="use crate::model::Window;\n";
  try{
    for(const arch of ["arm64","x64"])for(const local of [false,true]){
      const {index,file,out,run}=await setup(dir,(local?model:use)+methods,model,arch);
      const ts=run(undefined);
      expect(ts).toContain(local?"selected(): T":"selected<$impl0, $q, T>(this: Window<$impl0, $q, T>): T");
      expect(ts).toContain(local?"available(): bool":"available<$impl0, $impl1, T>(this: Window<$impl0, $impl1, T>): bool");
      expect(ts).not.toContain('"_"');
      await Bun.write(index.target(file),ts);
      await index.writePaths(new Map([[file,ts]]));
      const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
      await Bun.write(main,`import { ${local?"Window":"implWindow"} } from "./src/consumer";
const w=${local?'new Window<"l","r",string>({first:"左",second:"🦀",n:1})':'{first:"左",second:"🦀",n:1,...implWindow}'};
if(!w.available()||w.selected()!=="🦀")throw Error("region selection");`);
      const audit=auditProbe(dir,index.target(file),cfg);
      expect(audit.causes,audit.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const r=Bun.spawnSync(cmd,{cwd:out});
        expect(r.exitCode,r.stderr.toString()).toBe(0);
      }
    }
    for(const head of ["Window<'static,'q,T>","Window<'q,'q,T>","Window<'_,'q,i32>","Window<'_,'q,&T>"]){
      const {run}=await setup(dir,use+methods.replace("Window<'_, 'q,T>",head),model);
      expect(()=>run(undefined)).toThrow(SyntaxError);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("an out-of-line impl gives each method its declared trait and associated result",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-extension-bounds-"));
  const model=`pub trait Reader {
    type Data;
    fn read(&self)->Self::Data;
}
pub struct Input<T>{pub inner:T}`;
  const src=`use crate::model::{Input,Reader as Source};
impl<T> Input<T> where T:Source {
    pub fn fetch(&self)->T::Data { self.inner.read() }
    pub fn echo(&self, v:T::Data)->T::Data { v }
}`;
  try{
    for(const arch of ["arm64","x64"]){
      const {index,out,file,run}=await setup(dir,src,model,arch);
      const ts=run(undefined);
      expect(ts).toContain('fetch<T extends Source>(this: Input<T>): T["Data"]');
      expect(ts).toContain('echo<T extends Source>(this: Input<T>, v: T["Data"]): T["Data"]');
      expect(ts).toContain("this.inner.read()");
      await Bun.write(index.target(file),ts);
      await index.writePaths(new Map([[file,ts]]));
      const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
      await Bun.write(main,`import {implInput} from "./src/consumer";
class Label {declare readonly Data:string;read(){return "🦀";}}
const db={inner:new Label(),...implInput};
const text:string=db.fetch();
console.log(text,db.echo("檔案"));`);
      const audit=auditProbe(dir,index.target(file),cfg);
      expect(audit.causes,audit.log).toBe(0);
      const built=buildProbe(dir,main,cfg);
      expect(built.causes,built.log).toBe(0);
      for(const args of [[process.execPath,main],[built.probe]]){
        const r=Bun.spawnSync(args,{cwd:out});
        expect(r.exitCode,r.stderr.toString()).toBe(0);
        expect(r.stdout.toString()).toBe("🦀 檔案\n");
      }
    }
    for(const bad of [
      src.replace("T:Source","T:Unknown"),
      src.replace("T:Source","T:Source+Other"),
      src.replace("->T::Data","->T::Item"),
      src.replace("inner.read()","inner.unknown()"),
      src.replace("T:Source","T:Source, U:Copy"),
      src.replace("where T:Source",""),
    ]){
      const {run}=await setup(dir,bad,model);
      expect(()=>run(undefined),bad).toThrow(SyntaxError);
    }
  }finally{rmSync(dir,{force:true,recursive:true});}
},60000);

test("specialized out-of-line receivers retain concrete, repeated and permuted arguments",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-special-impl-"));
  const model=`pub struct Pair<A,B> {pub first:A,pub second:B}`;
  const source=`use crate::model::Pair;
impl<T> Pair<T,i32> {
    pub fn advance(&mut self,n:i32)->i32 {self.second+=n;self.second}
}
impl<T> Pair<T,T> {
    pub fn choose(&self,first:bool)->&T {if first {&self.first} else {&self.second}}
}
impl<X,Y> Pair<Y,X> {
    pub fn right(&self)->&X {&self.second}
}`;
  try{
    for(const arch of ["arm64","x64"]){
      const {file,index,out,run}=await setup(dir,source,model,arch),ts=run(undefined);
      expect(ts).toContain("advance<T>(this: Pair<T, i32>");
      expect(ts).toContain("choose<T>(this: Pair<T, T>");
      expect(ts).toContain("right<X, Y>(this: Pair<Y, X>");
      await Bun.write(index.target(file),ts);
      await index.writePaths(new Map([[file,ts]]));
      const main=join(out,"main.ts"),cfg=join(out,"tsconfig.json");
      await Bun.write(main,`import {implPair,implPair$1,implPair$2} from "./src/consumer";
const a={first:"🪵",second:11,...implPair,...implPair$1},b={first:"木",second:"🌳",...implPair,...implPair$2};
const n:number=a.advance(5),right:number=a.right(),other:string=b.choose(false);
console.log(n,right,a.second,other,b.right(),"advance" in b);`);
      expect(auditProbe(dir,index.target(file),cfg).causes).toBe(0);
      const {causes,log,probe}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const result=Bun.spawnSync(cmd,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe("16 16 16 🌳 🌳 false\n");
      }
    }
    for(const bad of [
      source.replace("Pair<T,i32>","Pair<bool,i32>"),
      source.replace("Pair<T,i32>","Pair<T,bool>"),
      source.replace("Pair<T,T>","Pair<T,bool>"),
      source.replace("Pair<Y,X>","Pair<Y,Y>"),
      source.replace("Pair<Y,X>","Pair<X,Y>"),
    ])expect((await setup(dir,bad,model)).run,bad).toThrow(SyntaxError);
  }finally{rmSync(dir,{force:true,recursive:true});}
},90000);

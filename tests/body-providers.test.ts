import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";

const declarations=`pub struct Reading<T>(pub T, pub i32);
pub struct Empty;
pub struct Point { pub x: i32, pub y: i32 }
pub struct Counter { pub value: i32 }
impl Counter {
    pub fn new(value: i32) -> Self { Self { value } }
    pub fn current(&self) -> i32 { self.value }
}
pub enum State { Unknown, Raw(i32), Valid { score: i32 } }
impl State {
    pub fn valid(score: i32) -> Self { Self::Valid { score } }
}`;
const operations=`use crate::model::{Reading as Sample, Empty, Point, Counter, State};
pub fn sample(value:i32, extra:i32) -> Sample<i32> { Sample(value, extra) }
pub fn empty() -> Empty { Empty }
pub fn add(x: i32, y:i32) -> i32 {
    let point = Point { x, y };
    let counter = Counter::new(point.x + point.y);
    let result = Counter { value: counter.current() };
    result.current()
}
pub fn select(input:i32) -> State {
    if input < 0 { State::Unknown }
    else if input == 0 { State::Raw(input) }
    else if input > 10 { State::Valid { score: input } }
    else { State::valid(input + 10) }
}`;
async function fixture(dir:string,arch:string,source=operations,model=declarations,root="pub mod consumer; pub mod model;"){
  const base=join(dir,"test"),out=join(dir,"out",arch);
  const file=join(base,"src/consumer.rs"),provider=join(base,"src/model.rs");
  await Bun.write(join(base,"Cargo.toml"),'[package]\nname="test_values"\nedition="2024"\n');
  await Bun.write(join(base,"src/lib.rs"),root);
  await Bun.write(file,source);
  await Bun.write(provider,model);
  const index=moduleIndex(base,out,hostCfg(arch,"linux"));
  const emit=(file:string,rs:string,code?:string)=>{
    const resolver=index.resolver(file,index.target(file),p=>p===provider?code:undefined,true);
    return bodyModule(rustTokens(rs,true),resolver.recordIndex!(),resolver);
  };
  return {file,provider,index,out,model:emit(provider,model),run:(code?:string)=>emit(file,source,code)};
}
test("concrete class, tuple, record and variant providers work through a named Rust import",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-construct-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {file,provider,index,out,run,model}=await fixture(dir,arch);
      const ts=run(model);
      expect(ts).toContain("new Sample(value, extra)");
      expect(ts).toContain("new Empty()");
      expect(ts).toContain("Counter.new(point.x + point.y)");
      expect(ts).toContain("new Counter({ value: counter.current() })");
      expect(ts).toContain("State.Valid({ score: input })");
      expect(ts).toContain("State.valid(input + 10)");
      await Bun.write(index.target(file),ts);
      await Bun.write(index.target(provider),model);
      await index.writePaths(new Map([[file,ts],[provider,model]]));
      const entry=join(out,"src/main.ts"),config=join(out,"tsconfig.json");
      await Bun.write(entry,`import {empty,add,sample,select} from "./consumer";
import {Reading, Empty} from "./model";
const reading = sample(5, 7);
console.log(reading instanceof Reading,reading._0,reading._1,empty() instanceof Empty,add(7,9));
for(const n of [-1,0,7,12]){
    const state=select(n);
    console.log(state.tag,state.tag==="Valid"?state.score:state.tag==="Raw"?state._0:-1);
}
`);
      for(const path of [file,provider]){
        const audit=auditProbe(dir,index.target(path),config);
        expect(audit.causes,audit.log).toBe(0);
      }
      const {probe,causes,log}=buildProbe(dir,entry,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const result=Bun.spawnSync(cmd,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe("true 5 7 true 16\nUnknown -1\nRaw 0\nValid 17\nValid 12\n");
      }
    }
  }finally{rmSync(dir,{force:true,recursive:true});}
},90000);

test("type-only inputs cannot replace concrete value providers or a missing method",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-no-construct-"));
  try{
    const {run,model}=await fixture(dir,"arm64");
    for(const bad of [
      undefined,"","export type Reading<T> = [T,number];",
      model.replace("export class Reading","class Reading"),
      model.replace("public _0: T","public _1: T"),
      model.replace("public _0: T, public _1: i32","public _1: T, public _0: i32"),
      model.replace("static new(","new("),
      model.replace("static new(value: i32)","static new()"),
      model.replace("export class Empty {}","export interface Empty {}"),
      model.replace("export const State","const State"),
      model.replace("Valid(fields:","Wrong(fields:"),
      model.replace("Raw(_0:","Raw(_1:"),
    ]){
      expect(bad).not.toBe(model);
      expect(()=>run(bad)).toThrow(SyntaxError);
    }
    for(const [src,model] of [
      [operations,declarations.replace("pub fn new","fn new")],
      [operations,declarations.replace("pub T, pub i32","T, pub i32")],
      [operations,declarations.replace("pub x: i32","x: i32")],
      [operations.replace("Sample(value, extra)","Sample(value, false)"),declarations],
      [operations.replace("Counter::new(point.x + point.y)","Counter::new(point.x, point.y)"),declarations],
      [operations.replace("State::Valid { score: input }","State::Valid { wrong: input }"),declarations],
    ]){
      const example=await fixture(dir,"arm64",src,model);
      expect(()=>example.run(example.model)).toThrow(SyntaxError);
    }
  }finally{rmSync(dir,{force:true,recursive:true});}
});

test("qualified payload constructors use the same verified namespace as their return types",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-namespace-construct-"));
  try{
    const source=`use crate::model as data;
pub fn meter(n:i32) -> data::Counter { data::Counter::new(n) }
pub fn sample(n:i32) -> data::Reading<i32> { data::Reading(n, 1) }
pub fn state(n:i32) -> data::State { data::State::Raw(n) }`;
    const {file,provider,index,out,run,model}=await fixture(dir,"arm64",source);
    const ts=run(model);
    expect(ts).toContain('import * as data from "test_values/model";');
    expect(ts).toContain('new data.Reading(n, 1)');
    expect(ts).toContain('data.State.Raw(n)');
    expect(ts).toContain('data.Counter.new(n)');
    expect(ts).not.toContain('"./@consumer"');
    await Bun.write(index.target(file),ts);
    await Bun.write(index.target(provider),model);
    await index.writePaths(new Map([[file,ts],[provider,model]]));
    const entry=join(out,"src/main.ts"),config=join(out,"tsconfig.json");
    await Bun.write(entry,`import {meter,sample,state} from "./consumer";
console.log(meter(8).current(),sample(4)._0,state(3).tag);`);
    const {probe,causes,log}=buildProbe(dir,entry,config);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(cmd,{cwd:out});
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString()).toBe("8 4 Raw\n");
    }
  }finally{rmSync(dir,{force:true,recursive:true});}
},45000);

const qualified=`use crate::model as data;
pub fn select(flag: bool) -> data::Mode {
    if flag { data::Mode::Fast } else { data::Mode::Slow }
}
pub fn score(mode: data::Mode) -> i32 {
    match mode {
        data::Mode::Fast => data::scale(5),
        data::Mode::Slow => 1,
    }
}`;
const dual=`pub mod consumer; pub mod model; pub use model::model;`;
const modelSource=`pub enum Mode { Slow, Fast }
pub fn scale(x:i32)->i32{x * 2}
pub fn model()->i32{99}`;

test("a qualified numeric variant and function share the actual module even with a same-name re-export",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-module-and-function-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {file,provider,index,out,run,model}=await fixture(dir,arch,qualified,modelSource,dual);
      const ts=run(model);
      expect(ts).toContain("import * as data ");
      expect(ts).toContain("data.Mode.Fast");
      expect(ts).toContain("data.scale(5)");
      await Bun.write(index.target(file),ts);
      await Bun.write(index.target(provider),model);
      await index.writePaths(new Map([[file,ts],[provider,model]]));
      const entry=join(out,"src/main.ts"),config=join(out,"tsconfig.json");
      await Bun.write(entry,`import {select,score} from "./consumer";
console.log(score(select(true)),score(select(false)));`);
      for(const path of [file,provider]){
        const audit=auditProbe(dir,index.target(path),config);
        expect(audit.causes,audit.log).toBe(0);
      }
      const {probe,causes,log}=buildProbe(dir,entry,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const result=Bun.spawnSync(cmd,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe("10 1\n");
      }
      for(const bad of [undefined,"",model.replace("export enum Mode","enum Mode"),
        model.replace("Fast","Incorrect"),model.replace("export function scale","function scale")]){
        expect(()=>run(bad)).toThrow(SyntaxError);
      }
    }
  }finally{rmSync(dir,{force:true,recursive:true});}
},90000);

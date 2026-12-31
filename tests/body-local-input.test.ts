import {expect,test} from "bun:test";
import {auditProbe,buildProbe} from "./native-audit";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";

const peer=`
use crate::consumer::{Packet as Parcel, Unknown};
pub struct Source<T> { pub pending: Parcel<T> }
impl<T> Source<T> {
    pub fn read(&self, key: u32, value: T) -> Result<Parcel<T>, Unknown> {
        if key == 0 { Err(Unknown::Empty) } else { Ok(Parcel { value }) }
    }
    pub fn write(&mut self, next: Parcel<T>) { self.pending = next; }
}
pub struct Point { pub x: u32, pub y: u32 }
`;
const rust=`
use crate::peer;
pub struct Packet<T> {
    pub value: T,
}
pub enum Unknown {
    Empty,
    Missing,
}
pub fn copy(source: &peer::Source<u32>, key: u32) -> Result<Packet<u32>, Unknown> {
    let packet = source.read(key, source.pending.value)?;
    Ok(packet)
}
pub fn remaining(source: &peer::Source<u32>) -> u32 {
    source.pending.value
}
pub fn fetch<T>(source: &peer::Source<T>, key: u32, value: T) -> Result<Packet<T>, Unknown> {
    source.read(key, value)
}
pub fn relay<T>(source: &mut peer::Source<T>, next: Packet<T>) {
    source.write(next);
}
pub fn sum(point: &peer::Point) -> u32 {
    let peer::Point { x, y } = point;
    *x + *y
}
`;
async function setup(dir:string,arch="arm64",consumer=rust,model=peer){
  const base=join(dir,"sample"),out=join(dir,"out",arch);
  await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
  const rs=(name:string)=>join(base,"src",name+".rs");
  const file=rs("consumer");
  await Bun.write(rs("lib"),"pub mod consumer; pub mod peer;");
  await Bun.write(rs("peer"),model);
  await Bun.write(file,consumer);
  const index=moduleIndex(base,out,hostCfg(arch,"linux"));
  const render=(source=consumer)=>{
    const resolver=index.resolver(file,index.target(file),()=>undefined,true);
    return bodyModule(rustTokens(source,true),resolver.recordIndex!(),resolver,source);
  };
  return {index,file,out,render};
}

test("a peer input can refer back to the consumer's exported generic and error",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-local-input-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {index,file,out,render}=await setup(dir,arch);
      const ts=render();
      expect(similarity(rust,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("if (!$0.ok) return $0;");
      expect(ts).toContain("const { x, y } = point;");
      await Bun.write(index.target(file),ts);
      await index.writePaths(new Map([[file,ts]]));
      const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
      const input=await Bun.file(join(out,"src/@consumer.d.ts")).text();
      expect(input).toContain('pending: import("./consumer").Packet<T>;');
      expect(input).toContain('read(x0: u32, x1: T): Result<import("./consumer").Packet<T>, import("./consumer").Unknown>;');
      expect(input).toContain('write(x0: import("./consumer").Packet<T>): void;');
      expect(input).not.toContain("export interface Packet");
      await Bun.write(main,`import {copy,remaining,fetch,relay,sum,Unknown,type Packet} from "./src/consumer";
import {Ok,Err,unwrap} from "@rc2ts/compat";
class Source<T> {
    constructor(public pending: Packet<T>) {}
    read(key:number,value:T) { return key===0 ? Err(Unknown.Empty) : Ok({value}); }
    write(next:Packet<T>) { this.pending=next; }
}
const source=new Source({value:42});
const pass=copy(source,1), fail=copy(source,0);
console.log(unwrap(pass).value,!fail.ok && fail.error===Unknown.Empty,sum({x:7,y:9}));
relay(source,{value:21});
const words=new Source({value:"earlier"});
const result=fetch(words,1,"later");
console.log(remaining(source),unwrap(result).value);
`);
      expect(auditProbe(dir,index.target(file),cfg).causes).toBe(0);
      const {probe,causes,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("42 true 16\n21 later\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("local inputs require matching declarations, visibility, owners and actual parameters",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-local-reject-"));
  try{
    const {render}=await setup(dir);
    expect(()=>render(rust.replace("pub value: T","pub renamed: T"))).toThrow(/unverified local declaration/);
    expect(()=>render(rust.replace("pub enum Unknown","pub(crate) enum Unknown"))).toThrow(/unverified local declaration/);
    for(const [consumer,model] of [
      [rust.replace("pub enum Unknown","enum Unknown"),peer],
      [rust.replace("pub struct Packet","pub(self) struct Packet"),peer],
      [rust,peer.replace("pub y: u32","y: u32")],
      [rust.replace("peer::Point { x, y }","peer::Other { x, y }"),peer+"pub struct Other { pub x:u32, pub y:u32 }"],
      [rust.replace("peer::Point { x, y }","peer::Absent { x, y }"),peer],
      [rust,peer.replace("Packet as Parcel, Unknown","Packet as Parcel")+"pub enum Unknown { Empty, Missing }"],
      [rust,peer.replace("Result<Parcel<T>","Result<Parcel<bool>")],
      [rust.replace("source: &mut peer::Source<T>","source: &peer::Source<T>"),peer],
    ]){
      const invalid=await setup(dir,"arm64",consumer,model);
      expect(invalid.render).toThrow(SyntaxError);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
});

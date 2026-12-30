import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {moduleIndex} from "../src/modules";
import {bodyModule} from "../src/body-emitter";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";

// These are direct emitter tests. A source file is counted as translated
// only after the separate whole-module similarity check has succeeded.
const records=`
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Default)]
pub enum Stage { #[default] Pending=3, Complete=9, Earlier=-1 }

#[derive(Clone, Debug, PartialEq, Eq, Default)]
pub struct Packet<'a, T> {
    pub name: &'a str,
    pub part: Option<T>,
    pub items: Vec<T>,
}

#[derive(Clone, Copy, Eq, PartialEq, Debug)]
pub struct View<'a, T> { pub value: &'a T, pub bytes: &'a [u8] }

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub enum Event<'a, T> {
    #[default]
    Empty,
    Data(T),
    Batch(Vec<T>),
    Named { label: &'a str, count: i32 },
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug, Default)]
pub struct Metrics { pub active:bool, pub amount:u64, pub index:Stage }

pub fn duplicate<'a>(value: &Packet<'a,i32>) -> Packet<'a,i32> { value.clone() }
pub fn blank<'a>() -> Packet<'a,i32> { Default::default() }
pub fn matches<'a>(left: &Packet<'a,i32>, right: &Packet<'a,i32>) -> bool { left.eq(right) }
pub fn describe<'a>(item: &Event<'a,i32>)->String { format!("{:?}",item) }
pub fn again<'a>(item: &Event<'a,i32>)->Event<'a,i32> { item.clone() }
pub fn next() -> Stage { Stage::default() }
pub fn inspect(item: &Stage) -> String { format!("{:?}",item) }
`;
const runRecords=`
import {Packet,View,Metrics,Stage,Event,duplicate,matches,blank,describe,again,next,inspect} from "./owner";
import {FormatBuffer} from "@rc2ts/atomic-words";
const p=new Packet<"life",number>({name:"x",part:7,items:[1,4,5]});
const q=duplicate(p);
if(q.items===p.items||q.name!=="x"||!matches(p,q))throw Error("deep clone");
q.items.push(12);
if(matches(p,q)||p.items.length!==3||blank().items===blank().items)throw Error("independent storage");
const b=new FormatBuffer();
if(!p.fmt(b,x=>x).ok)throw Error("debug");
console.log(b.text);
const a=new View<"life",number>({value:3,bytes:[1,4]});
const v=a.clone(x=>x);
if(v.bytes!==a.bytes||v.value!==a.value)throw Error("reference");
const e=Event.Batch<"life",number>([7,8]);
const copy=again(e);
if(copy.tag!=="Batch"||e.tag!=="Batch"||copy._0===e._0)throw Error("enum clone");
console.log(describe(copy),describe(Event.Named<"life",number>({label:"cat",count:8})),describe(Event.Empty));
if(next()!==3||Stage.Earlier!==-1||Metrics.default().index!==3)throw Error("default");
const m=Metrics.default();
if(m.cmp(new Metrics({active:true,amount:0n,index:3}))!==-1)throw Error("cmp");
console.log(inspect(Stage.Earlier));
`;

const input="#[derive(Debug,PartialEq,Eq)] pub struct Info<T> { pub value:T, pub flag:bool }";
const rows=`
use crate::data::Info;
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Snapshot<'a> {
    pub input: &'a Info<i32>,
    pub origin: &'a str,
}
pub fn read<'a>(s: &Snapshot<'a>) -> String { format!("{:?}", s) }
pub fn equal<'a>(a: &Snapshot<'a>, b: &Snapshot<'a>) -> bool { a.eq(b) }
`;
const runRows=`

import {Snapshot,read,equal} from "./owner";
const a=new Snapshot<"live">({input:{value:4,flag:true},origin:"src"});
const b=a.clone();
const c=new Snapshot<"live">({input:{value:4,flag:false},origin:"src"});
if(!equal(a,b)||a.input!==b.input||equal(a,c))throw Error("projection");
console.log(read(a));
`;
async function fixture(dir:string,source:string,model=input,arch="arm64"){
  const base=join(dir,"sample"),out=join(dir,arch),file=join(base,"src/owner.rs");
  await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
  await Bun.write(join(base,"src/lib.rs"),"pub mod data; pub mod owner;");
  await Bun.write(join(base,"src/data.rs"),model);
  await Bun.write(file,source);
  const idx=moduleIndex(base,out,hostCfg(arch,"linux"));
  const dest=idx.target(file),r=idx.resolver(file,dest,()=>undefined,true);
  const code=bodyModule(rustTokens(source,true),r.recordIndex!(),r);
  return {idx,file,dest,code,out};
}
for(const [name,source,runner,expected] of [
  ["generic records and payloads",records,runRecords,
    'Packet { name: "x", part: Some(7), items: [1, 4, 5] }\nBatch([7, 8]) Named { label: "cat", count: 8 } Empty\nEarlier\n'],
  ["derived input projections",rows,runRows,'Snapshot { input: Info { value: 4, flag: true }, origin: "src" }\n']
]){
  test(name+" retain their arguments, lifetimes and operation order",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-body-derive-"));
    try{
      for(const arch of ["arm64","x64"]){
        const {idx,file,dest,code,out}=await fixture(dir,source,input,arch);
        if(source===records){
          expect(code).toContain("class Packet<$a, T>");
          expect(code).toContain("type Event<$a, T>");
          expect(code).toContain("$cloneT: (value: T) => T");
        }else{
          expect(code).toContain("class Snapshot<$a>");
          expect(code).toContain("input: Info<i32>");
          expect(code).toContain("this.input.flag");
        }
        await Bun.write(dest,code);
        await idx.writePaths(new Map([[file,code]]));
        const entry=join(out,"src/run.ts"),config=join(out,"tsconfig.json");
        await Bun.write(entry,runner);
        const report=auditProbe(dir,dest,config);
        expect(report.causes,report.log).toBe(0);
        const {probe,causes,log}=buildProbe(dir,entry,config);
        expect(causes,log).toBe(0);
        for(const command of [[process.execPath,"--tsconfig-override="+config,entry],[probe]]){
          const result=Bun.spawnSync(command,{cwd:out});
          expect(result.exitCode,result.stderr.toString()).toBe(0);
          expect(result.stdout.toString()).toBe(expected);
        }
      }
    }finally{rmSync(dir,{recursive:true,force:true});}
  },120000);
}

test("unsupported derives, invalid defaults and unproven or inaccessible fields fail the module",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-body-derive-errors-"));
  try{
    for(const [from,to] of [["#[default] Pending","Pending"],["Complete=9","#[default] Complete=9"],
      ["    Data(T),","    #[default] Data(T),"],["pub part: Option<T>","pub part: Option<Option<T>>"],
      ["Debug, PartialEq","Debug, Hash, PartialEq"],["pub active:bool","pub active:f32"],
      ["pub value: &'a T","pub value: &'a mut T"],["pub items: Vec<T>","pub items: Vec<U>"],
      ["pub amount:u64","pub amount:String"],["pub name: &'a str","pub name: &'b str"]]){
      await expect(fixture(dir,records.replace(from,to))).rejects.toThrow(SyntaxError);
    }
    for(const model of [input.replace("pub flag","flag"),input.replace("Debug,",""),
      input.replace(",Eq)]",")]"),input.replace("PartialEq,",""),input.replace("bool","Missing")]){
      await expect(fixture(dir,rows,model)).rejects.toThrow(SyntaxError);
    }
    await expect(fixture(dir,rows.replace("Info<i32>","Info<i32,u64>"))).rejects.toThrow(SyntaxError);
    await expect(fixture(dir,rows+"fn unknown(){missing!();}")).rejects.toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

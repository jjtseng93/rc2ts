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
      ["Debug, PartialEq","Debug, Unknown, PartialEq"],["pub active:bool","pub active:f32"],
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

const hashTypes=`
#[derive(Hash)] pub struct Row(pub u8,pub u16,pub i8,pub i128,pub bool,pub char,pub String);
#[derive(Hash)] pub enum Empty { A }
#[derive(Hash)] pub enum All { B=3,D=-1 }
#[derive(Hash)] pub enum Data { A,B(u32),C{n:bool} }
#[derive(Hash)] pub enum Single { Only(u32) }
#[derive(Hash)] pub struct Packet<T>(pub T, pub Option<u8>,pub Result<u8,u8>);
#[derive(Hash)] pub struct Unit(pub Packet<i32>, pub Vec<u16>, pub Vec<bool>, pub Vec<char>);
`;
test("Hash keeps the original scalar operations, native integer slice bytes and enum discriminants",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-derived-hash-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {idx,file,dest,code,out}=await fixture(dir,hashTypes,input,arch);
      expect(code).toContain("this._0.hash(state,");
      await Bun.write(dest,code);
      await idx.writePaths(new Map([[file,code]]));
      const entry=join(out,"src/run.ts"),config=join(out,"tsconfig.json");
      await Bun.write(entry,`import {Row,Empty,All,Data,Single,Unit,Packet} from "./owner";
import {FxHasher,Hash} from "@rc2ts/hash";
const observed=FxHasher.default(),expected=FxHasher.default();
new Row(1,256,-8,-90n,false,"🦀","甲🦀").hash(observed);
expected.write_u8(1);expected.write_u16(256);expected.write_i8(-8);expected.write_i128(-90n);
expected.write_u8(0);expected.write_u32(129408);expected.write([231,148,178,240,159,166,128]);expected.write_u8(255);
function verify(){
  if(observed.finish()!==expected.finish())throw Error("Hash operation mismatch");
}
verify();
Empty.hash(Empty.A,observed);verify();
All.hash(All.B,observed);expected.write_isize(3);verify();
All.hash(All.D,observed);expected.write_isize(-1);verify();
Data.A.hash(observed);expected.write_isize(0);verify();
Data.B(2).hash(observed);expected.write_isize(1);expected.write_u32(2);verify();
Data.C({n:true}).hash(observed);expected.write_isize(2);expected.write_u8(1);verify();
Single.Only(42).hash(observed);expected.write_u32(42);verify();
new Unit(new Packet(-3,123,{ok:false,error:3}),[1,2],[true,false],["a","🦀"]).hash(observed);
expected.write_i32(-3);expected.write_isize(1);expected.write_u8(123);expected.write_isize(1);expected.write_u8(3);
expected.write_length_prefix(2);expected.write([1,0,2,0]);
expected.write_length_prefix(2);expected.write_u8(1);expected.write_u8(0);
expected.write_length_prefix(2);expected.write_u32(97);expected.write_u32(129408);verify();
new Packet("測試",null,{ok:true,value:1}).hash(observed,Hash.str);
expected.write_str("測試");expected.write_isize(0);expected.write_isize(0);expected.write_u8(1);verify();
`);
      const report=auditProbe(dir,dest,config);
      expect(report.causes,report.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,entry,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const result=Bun.spawnSync(cmd,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
      }
    }
    for(const bad of [
      "#[derive(Hash)] pub struct Bad(pub f64);",
      "#[derive(Hash)] pub struct Bad<T>(pub Vec<T>);",
      "pub struct Data(pub i32); #[derive(Hash)] pub struct Bad(pub Data);",
      "trait Hash {} #[derive(Hash)] pub struct Bad(pub u32);",
      "#[derive(Hash,Hash)] pub struct Bad(pub u32);",
    ])await expect(fixture(dir,bad)).rejects.toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("an imported Hash input verifies its own derive and projects only accessible fields",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-input-hash-"));
  const data=`#[derive(Clone, Copy, PartialEq, Eq, Hash)] pub struct Key<T> {pub id:T,pub suffix:&'static str}`;
  const rs=`use crate::data::Key as Label;
#[derive(Hash,PartialEq,Eq)] pub struct Item<'a>{pub value:&'a Label<u32>}`;
  try{
    for(const arch of ["arm64","x64"]){
      const {idx,file,dest,code,out}=await fixture(dir,rs,data,arch);
      expect(code).toContain("state.write_u32(this.value.id); state.write_str(this.value.suffix);");
      await Bun.write(dest,code);
      await idx.writePaths(new Map([[file,code]]));
      const entry=join(out,"src/main.ts"),config=join(out,"tsconfig.json");
      await Bun.write(entry,`import {Item} from "./owner";
import {FxHasher} from "@rc2ts/hash";
const row=new Item({value:{id:2026,suffix:"甲🦀"}});
const a=FxHasher.default(),b=FxHasher.default();
row.hash(a);
b.write_u32(2026);b.write_str("甲🦀");
if(!row.eq(row)||a.finish()!==b.finish())throw Error("bad projected hash");`);
      expect(auditProbe(dir,dest,config).causes).toBe(0);
      const {probe,causes,log}=buildProbe(dir,entry,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
      }
    }
    for(const bad of [
      data.replace(", Hash",""),data.replace("Hash","other::Hash"),data.replace("pub id","id"),
      data.replace("pub id:T","pub id:f32"),data.replace("Hash","Hash, Hash"),"trait Hash {}"+data,
    ])await expect(fixture(dir,rs,bad)).rejects.toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

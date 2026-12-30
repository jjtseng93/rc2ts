import {test,expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";
import {collectionLibrary} from "./hash-package";

const source=`
use std::collections::BTreeMap;
pub fn table()->BTreeMap<String,u32>{BTreeMap::new()}
pub fn insert(t:&mut BTreeMap<String,u32>,k:String,v:u32)->Option<u32>{t.insert(k,v)}
pub fn get<'a>(t:&'a BTreeMap<String,u32>,k:&str)->Option<&'a u32>{t.get(k)}
pub fn delete_key(t:&mut BTreeMap<String,u32>,k:&str)->Option<u32>{t.remove(k)}
pub fn flag(m:&BTreeMap<&'static str,bool>,k:&str)->bool{m.contains_key(k)&&m[k]}
pub fn flags()->BTreeMap<&'static str,bool>{BTreeMap::from([("a",true),("b",false)])}
pub fn sorted(t:&BTreeMap<String,u32>)->Vec<&String>{t.keys().collect()}
pub fn values(t:&BTreeMap<String,u32>)->Vec<&u32>{t.values().rev().collect()}
pub fn entries(t:&BTreeMap<String,u32>)->Vec<(&String,&u32)>{t.iter().collect()}
pub fn pairs(t:BTreeMap<String,u32>)->Vec<(String,u32)>{t.into_iter().collect()}
pub fn from_pairs(xs:Vec<(String,u32)>)->BTreeMap<String,u32>{xs.into_iter().collect()}
pub fn after_first(xs:Vec<(String,u32)>)->BTreeMap<String,u32>{
    let mut it=xs.into_iter();
    it.next();
    it.collect()
}
pub fn after_last(t:&BTreeMap<String,u32>)->Vec<(&String,&u32)>{
    let mut it=t.iter();
    it.next_back();
    it.collect()
}
pub fn extend(t:&mut BTreeMap<String,u32>,xs:Vec<(String,u32)>){t.extend(xs.into_iter());}
pub fn joined(t:&BTreeMap<String,u32>)->String{
    let mut s=String::new();
    for (name,_) in t {s.push_str(name);}
    s
}
pub fn joined_owned(t:BTreeMap<String,u32>)->String{
    let mut s=String::new();
    for (name,_) in t {s.push_str(&name);}
    s
}
`;
const entry=`
import * as api from "./lib";
const t=api.table();
if(api.insert(t,"🦀",0)!==null||api.insert(t,"🦀",1)!==0||api.get(t,"🦀")!==1)throw Error("replace");
if(api.insert(t,"\\uE000",2)!==null||api.insert(t,"界",3)!==null||api.insert(t,"z",4)!==null)throw Error("add");
const order="z界\\uE000🦀";
if(api.sorted(t).join("")!==order||api.values(t).join("")!=="1234"||api.joined(t)!==order)throw Error("ordering");
const pairs=api.entries(t);
if(pairs[0]?.[0]!=="z"||pairs[3]?.[1]!==1||api.joined_owned(api.from_pairs(pairs))!==order)throw Error("pairs");
if(api.after_first([["drop",7],["keep",1]]).contains_key("drop")||api.after_last(t).length!==3)throw Error("cursor");
if(api.delete_key(t,"界")!==3||api.get(t,"界")!==null||api.delete_key(t,"界")!==null)throw Error("remove");
api.extend(t,[["z",5],["界",0]]);
if(api.pairs(t)[0]?.[1]!==5||api.delete_key(t,"界")!==0)throw Error("extend");
const flags=api.flags();
if(!api.flag(flags,"a")||api.flag(flags,"b")||api.flag(flags,"c"))throw Error("index");
`;
test("BTreeMap uses Rust UTF-8 ordering for borrowed and owned entries",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-ordered-"));
  try{
    const base=join(dir,"sample"),file=join(base,"src/lib.rs");
    await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
    await Bun.write(file,source);
    let previous:string|undefined;
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),idx=moduleIndex(base,out,hostCfg(arch,"linux"),new Map(),await collectionLibrary(dir));
      const target=idx.target(file),r=idx.resolver(file,target,()=>undefined,true);
      const emit=(s:string)=>bodyModule(rustTokens(s,true),r.recordIndex!(),r);
      const ts=emit(source);
      if(previous)expect(ts).toBe(previous);
      previous=ts;
      expect(ts).toContain("BTreeMap.new()");
      expect(ts).toContain("t.insert(k, v)");
      expect(ts).toContain("BTreeMap.from_iter(xs)");
      expect(ts).toContain("BTreeMap.from_cursor(it)");
      for(const bad of [
        "pub fn float(m:&BTreeMap<f64,u32>,k:&f64)->bool{m.contains_key(k)}",
        "pub fn wrong(m:&BTreeMap<u32,u32>,k:&i32)->bool{m.contains_key(k)}",
        "pub fn mutate(m:&BTreeMap<u32,u32>){m.clear();}",
        "pub fn borrow(m:&mut BTreeMap<u32,u32>)->Vec<(&u32,&mut u32)>{m.into_iter().collect()}",
      ])expect(()=>emit(source+bad)).toThrow();
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[file,ts]]));
      const config=join(out,"tsconfig.json"),main=join(out,"src/main.ts");
      await Bun.write(main,entry);
      expect(auditProbe(dir,target,config).causes).toBe(0);
      const built=buildProbe(dir,main,config);
      expect(built.causes,built.log).toBe(0);
      for(const cmd of [[process.execPath,main],[built.probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.stderr.toString()).toBe("");
        expect(run.exitCode).toBe(0);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

import {test,expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";
import {hashPackage,collectionLibrary} from "./hash-package";

const source=`
use std::collections::{HashMap,HashSet};
use rustc_hash::{FxHashMap,FxHashSet,FxBuildHasher};
pub fn create()->HashMap<String,String>{HashMap::new()}
pub fn by_default()->HashMap<String,String>{Default::default()}
pub fn empty()->HashSet<String>{HashSet::new()}
pub fn push(m:&mut HashMap<String,String>,k:String,v:String)->Option<String>{m.insert(k,v)}
pub fn lookup<'a>(m:&'a HashMap<String,String>,k:&str)->Option<&'a String>{m.get(k)}
pub fn flags(env:&HashMap<String,String>)->String{env.get("RUSTFLAGS").cloned().unwrap_or_default()}
pub fn put(env:&mut HashMap<String,String>){let flags=env.get("RUSTFLAGS").cloned().unwrap_or_default();env.insert("RUSTDOCFLAGS".to_string(),flags);}
pub fn entries(env:&HashMap<String,String>)->Vec<(&str,&str)>{env.iter().map(|(k,v)|(k.as_str(),v.as_str())).collect::<Vec<_>>()}
pub fn pairs(env:&HashMap<String,String>)->Vec<(&String,&String)>{env.iter().collect()}
pub fn keys(env:&HashMap<String,String>)->Vec<&String>{env.keys().collect()}
pub fn values(env:&HashMap<String,String>)->Vec<&String>{env.values().collect()}
pub fn key_set(env:&HashSet<String>)->Vec<&String>{env.iter().collect()}
pub fn count(env:&HashMap<String,String>)->usize{env.iter().len()}
pub fn inferred(k:String,v:String)->usize{let mut env=HashMap::new();env.insert(k,v);env.len()}
pub fn literal()->HashMap<String,String>{HashMap::from([("VAR".to_string(),"val".to_string())])}
pub fn from_items(items:Vec<(String,String)>)->HashMap<String,String>{HashMap::from_iter(items)}
pub fn from_values(items:Vec<String>)->HashSet<String>{HashSet::from_iter(items)}
pub fn collect(items:Vec<(String,String)>)->HashMap<String,String>{items.into_iter().collect()}
pub fn collect_keys(items:Vec<(String,String)>)->HashSet<String>{items.into_iter().map(|(k,_)|k).collect::<HashSet<_>>()}
pub fn add_keys(items:Vec<(String,String)>,m:&mut HashMap<String,String>){m.extend(items);}
pub fn add_iter(items:Vec<(String,String)>,m:&mut HashMap<String,String>){m.extend(items.into_iter());}
pub fn add_set(items:Vec<String>,s:&mut HashSet<String>){s.extend(items.into_iter());}
pub fn from_cursor(items:Vec<(String,String)>)->HashMap<String,String>{HashMap::from_iter(items.into_iter())}
pub fn map_from(items:Vec<(String,String)>)->HashMap<String,String>{let result:HashMap<_,_>=items.into_iter().collect();result}
pub fn get_dir(env:&HashMap<String,String>)->Option<&String>{env.get("DIR").filter(|dir|!dir.is_empty())}
pub fn changed(env:&HashMap<String,String>)->bool{env.get("RUSTC").map(|s|s.as_str()).is_some()}
pub fn empty_set()->HashSet<String>{HashSet::from([])}
pub fn borrowed_set(values:&[u32])->HashSet<&u32>{HashSet::from_iter(values)}
pub fn infer_extend(items:Vec<String>)->usize{let mut set=HashSet::new();set.extend(items);set.len()}
pub fn folded(items:Vec<(String,String)>)->HashMap<String,String>{let result=items.into_iter().collect::<HashMap<_,_>>();result}
pub fn fx_map(items:Vec<(String,String)>)->FxHashMap<String,String>{items.into_iter().collect::<FxHashMap<_,_>>()}
pub fn fx_set(items:Vec<String>)->FxHashSet<String>{FxHashSet::from_iter(items)}
pub fn fx_read(env:&FxHashMap<String,String>)->Vec<(&String,&String)>{env.iter().collect()}
pub fn slots(items:Vec<String>)->HashSet<String>{let mut seen=HashSet::default();seen.extend(items);seen}
`;
const failures=[
  "pub fn bad_hasher()->HashMap<String,String>{HashMap::with_hasher(Default::default())}",
  "pub fn bad_keys(m:&HashSet<f64>,k:&f64)->bool{m.contains(k)}",
  "pub fn unexpected()->HashMap<String,String,FxBuildHasher>{HashMap::new()}",
  "pub fn disguised()->HashMap<String,String>{FxHashMap::default()}",
  "pub fn wrong_storage()->FxHashMap<String,String>{HashMap::new()}",
  "pub fn wrong_hasher(env:&HashMap<u32,u32>)->&FxBuildHasher{env.hasher()}",
  "pub fn wrong_constructor()->FxHashMap<u32,u32>{FxHashMap::new()}",
  "pub fn wrong_borrow(env:&HashMap<u32,u32>)->Vec<(u32,u32)>{env.iter().collect()}",
  "pub fn reverse(env:&HashMap<u32,u32>)->Vec<(&u32,&u32)>{env.iter().rev().collect()}",
  "pub fn not_pairs(xs:Vec<u32>)->HashMap<u32,u32>{xs.into_iter().collect()}",
  "pub fn wrong_key(xs:Vec<(usize,String)>)->HashMap<u32,String>{xs.into_iter().collect()}",
  "pub fn wrong_item(xs:Vec<usize>)->HashSet<u32>{HashSet::from_iter(xs)}",
  "pub fn wrong_from(xs:Vec<u32>)->HashSet<u32>{HashSet::from(xs)}",
  "pub fn bad_extend(m:&mut HashSet<u32>,xs:Vec<String>){m.extend(xs);}",
  "pub fn bad_shared(m:&HashSet<u32>,xs:Vec<u32>){m.extend(xs);}",
  "pub fn bad_collect(xs:Vec<(u8,u8)>)->HashSet<(u8,u8)>{xs.into_iter().collect()}",
  "pub fn bad_nullable(xs:&HashMap<String,Option<String>>)->usize{xs.values().count()}",
  "pub fn bad_mut(env:&mut HashMap<u32,u32>)->Vec<(&u32,&mut u32)>{env.into_iter().collect()}",
];
const entry=`
import {create,by_default,empty,push,lookup,flags,put,entries,pairs,keys,values,key_set,count,inferred} from "./lib";
const t=create(),b=by_default(),s=empty();
if(!b.is_empty()||flags(t)!==""||push(t,"RUSTFLAGS","🚲")!==null||flags(t)!=="🚲"||lookup(t,"RUSTFLAGS")!=="🚲")throw Error("storage");
put(t);if(lookup(t,"RUSTDOCFLAGS")!=="🚲"||count(t)!==2||inferred("a","b")!==1)throw Error("put");
if(entries(t).length!==2||pairs(t).length!==2||keys(t).length!==2||values(t).length!==2||!s.insert("x")||key_set(s)[0]!=="x")throw Error("iteration");
import {literal,from_items,from_values,collect,collect_keys,add_keys} from "./lib";
const pairs2:[string,string][]=[["KEY","A"],["KEY","B"],["OTHER","🦀"]];
if(lookup(literal(),"VAR")!=="val"||lookup(from_items(pairs2),"KEY")!=="B"||from_values(["V","V","W"]).len()!==2)throw Error("from");
if(lookup(collect(pairs2),"OTHER")!=="🦀"||collect_keys(pairs2).len()!==2)throw Error("collect");add_keys(pairs2,t);
if(t.len()!==4||lookup(t,"KEY")!=="B")throw Error("extend");
import {add_iter,add_set,from_cursor,map_from,get_dir,changed,empty_set,borrowed_set,infer_extend,folded} from "./lib";
const u=empty_set();add_set(["/",".","/"],u);if(u.len()!==2)throw Error("iterator");
add_iter([["DIR","x"],["RUSTC","tool"]],t);if(get_dir(t)!=="x"||!changed(t))throw Error("map");
for(const table of [from_cursor(pairs2),map_from(pairs2),folded(pairs2)])if(lookup(table,"KEY")!=="B")throw Error("collection");
if(borrowed_set([1,2,1]).len()!==2||infer_extend(["A","A"])!==1)throw Error("set");
import {fx_map,fx_set,fx_read,slots} from "./lib";
const fm=fx_map(pairs2);if(fm.index("KEY")!=="B"||fx_read(fm).length!==2||fx_set(["K","K"]).len()!==1)throw Error("Fx");
if(slots(["x","x","y"]).len()!==2)throw Error("deferred");
`;
test("std HashMap and HashSet distinguish builders and preserve pair iteration and collection",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-std-hash-"));
  try{
    const base=join(dir,"sample"),file=join(base,"src/lib.rs"),dep=await hashPackage(dir);
    await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n[dependencies]\nrustc-hash="2.1.4"\n');
    await Bun.write(file,source);
    let previous:string|undefined;
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),cfg=hostCfg(arch,"linux");
      const idx=moduleIndex(base,out,cfg,new Map(),await collectionLibrary(dir),[dep]);
      const target=idx.target(file),r=idx.resolver(file,target,()=>undefined,true);
      const emit=(s:string)=>bodyModule(rustTokens(s,true),r.recordIndex!(),r);
      const ts=emit(source);
      if(previous)expect(ts).toBe(previous);
      previous=ts;
      expect(ts).toContain("env.iter().map<[str, str]>");
      expect(ts).toContain("HashMap.new()");
      expect(ts).toContain("FxHashMap.from_iter(");
      for(const bad of failures)expect(()=>emit(source+bad)).toThrow();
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

import {test,expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";
import {hashPackage,collectionLibrary} from "./hash-package";

const keys=`
use std::num::NonZero;
#[derive(Clone,Copy,PartialEq,Eq,Hash)]
pub struct Job(pub NonZero<u64>);
#[derive(Clone,Copy,PartialEq,Eq,Hash)]
pub struct Local {pub ordinal:u32}
#[derive(Clone,Copy,PartialEq,Eq)]
pub struct Unhashed(pub u32);
pub struct Custom(pub u32);
#[derive(Clone,Copy,PartialEq,Eq,Hash)]
pub struct Nested(pub Local);
#[derive(Clone,Copy,PartialEq,Eq,Hash)]
pub struct Private(u32);
#[derive(Clone,Copy,PartialEq,Eq,Hash)]
pub struct Other(pub u32,pub u32);
`;
const source=`
use rustc_hash::{FxHashMap,FxHashSet};
use std::num::NonZero as Nz;
use crate::keys::{Job,Local};
pub fn create()->FxHashMap<Job,String>{FxHashMap::default()}
pub fn init()->FxHashSet<Local>{FxHashSet::default()}
pub fn make(n:u64)->Option<Nz<u64>>{Nz::new(n)}
pub fn read(n:Nz<u64>)->u64{n.get()}
pub fn trailing(n:Nz<u32>)->u32{n.trailing_zeros()}
pub fn small(n:u32)->Option<Nz<u32>>{Nz::<u32>::new(n)}
pub fn put(m:&mut FxHashMap<Job,String>,k:Job,v:String)->Option<String>{m.insert(k,v)}
pub fn get(m:&FxHashMap<Job,String>,k:Job)->Option<&String>{m.get(&k)}
pub fn at(m:&FxHashMap<Job,String>,k:Job)->&String{&m[&k]}
pub fn has(m:&FxHashMap<Job,String>,k:Job)->bool{m.contains_key(&k)}
pub fn delete(m:&mut FxHashMap<Job,String>,k:Job)->Option<String>{m.remove(&k)}
pub fn clear(m:&mut FxHashMap<Job,String>){m.clear();}
pub fn entry_count(m:&FxHashMap<Job,String>)->usize{m.len()}
pub fn mark(set:&mut FxHashSet<Local>,k:Local)->bool{set.insert(k)}
pub fn marked(set:&FxHashSet<Local>,k:Local)->bool{set.contains(&k)}
pub fn unmark(set:&mut FxHashSet<Local>,k:Local)->bool{set.remove(&k)}
pub fn by_nz(m:&mut FxHashMap<Nz<u32>,bool>,k:Nz<u32>,v:bool)->Option<bool>{m.insert(k,v)}
pub fn inferred(k:Job,v:String)->bool{let mut m=FxHashMap::default();m.insert(k,v);m.contains_key(&k)}
pub fn computed(m:&mut FxHashMap<Job,String>,items:&[Job],v:String)->Option<String>{m.insert(items[0],v)}
pub fn read_first(m:&FxHashMap<Job,String>,items:&[Job])->bool{m.contains_key(&items[0])}
`;
const failures=[
  "pub fn bad_type(n:i64)->Option<Nz<i64>>{Nz::new(n)}",
  "pub fn bad_cmp(m:&FxHashSet<crate::keys::Custom>,k:crate::keys::Custom)->bool{m.contains(&k)}",
  "pub fn bad_derive(m:&FxHashSet<crate::keys::Unhashed>,k:crate::keys::Unhashed)->bool{m.contains(&k)}",
  "pub fn bad_nested(m:&FxHashSet<crate::keys::Nested>,k:crate::keys::Nested)->bool{m.contains(&k)}",
  "pub fn bad_private(m:&FxHashSet<crate::keys::Private>,k:crate::keys::Private)->bool{m.contains(&k)}",
  "pub fn bad_borrow(n:&u32)->Option<Nz<u32>>{Nz::new(n)}",
  "pub fn bad_unsigned(n:u32)->Option<Nz<u64>>{Nz::<u64>::new(n)}",
  "pub fn bad_bounds(n:usize)->Option<Nz<usize>>{Nz::new(n)}",
  "pub fn bad_generic<N>(n:N)->Option<Nz<N>>{Nz::new(n)}",
  "pub fn bad_ctor(n:u32)->Nz<u32>{Nz::new_unchecked(n)}",
  "pub fn bad_key(m:&FxHashMap<Job,String>,k:Local)->bool{m.contains_key(&k)}",
  "pub fn bad_cmp2(m:&FxHashSet<crate::keys::Other>,k:crate::keys::Other)->bool{m.contains(&k)}",
  "pub fn bad_tuple(m:&FxHashSet<(u32,u32)>,k:(u32,u32))->bool{m.contains(&k)}",
];
const entry=`
import {create,init,make,read,small,trailing,put,get,at,has,$delete,clear,entry_count,mark,marked,unmark,by_nz,inferred} from "./run";
import {FxHashMap} from "@rc2ts/hash";
import type {NonZero} from "@rc2ts/compat";
const a={_0:make(0xffff_ffff_ffff_fffen)!},b={_0:make(0xffff_ffff_ffff_fffen)!};
const c={_0:make(0xffff_ffff_ffff_ffffn)!};
if(read(a._0)!==0xffff_ffff_ffff_fffen||make(0n)!==null||small(0)!==null||trailing(small(16)!)!==4)throw Error("nonzero");
const m=create(),s=init();
if(put(m,a,"x")!==null||put(m,b,"y")!=="x"||get(m,a)!=="y"||at(m,b)!=="y"||!has(m,b)||has(m,c))throw Error("map");
if(m.keys().next()!==a)throw Error("replacement changed first key");
if(put(m,c,"z")!==null||entry_count(m)!==2||$delete(m,b)!=="y"||get(m,a)!==null||get(m,c)!=="z")throw Error("distinct");
clear(m);if(entry_count(m)!==0||!inferred(a,"x"))throw Error("clear");
if(!mark(s,{ordinal:3})||mark(s,{ordinal:3})||!marked(s,{ordinal:3})||!unmark(s,{ordinal:3})||marked(s,{ordinal:3}))throw Error("set");
const observed=FxHashMap.default<NonZero<number>,boolean>();
if(by_nz(observed,small(3)!,false)!==null||by_nz(observed,small(3)!,true)!==false)throw Error("nz");
import {computed,read_first} from "./run";
if(computed(m,[a],"A")!==null||!read_first(m,[b])||read_first(m,[c]))throw Error("computed");
let refused=0;try{m.get(a);}catch{refused++}
try{m.insert(a,"raw");}catch{refused++}
if(refused!==2||get(m,b)!=="A")throw Error("mixed key representation");
`;
test("verified single-field keys use their scalar identities and preserve the original keys",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-hash-key-"));
  try{
    const base=join(dir,"sample"),file=join(base,"src/run.rs"),dep=await hashPackage(dir);
    await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n[dependencies]\nrustc-hash="2.1.4"\n');
    const lib=await collectionLibrary(dir);
    for(const [crate,items] of [
      ["core","mod nonzero { pub struct NonZero<T>(T); } pub use self::nonzero::NonZero;"],
      ["std","pub use core::num::NonZero;"],
    ]){
      const src=join(lib,crate,"src/lib.rs");
      await Bun.write(src,await Bun.file(src).text()+"\npub mod num {"+items+"}\n");
    }
    await Bun.write(join(base,"src/lib.rs"),"pub mod run; pub mod keys;");
    await Bun.write(join(base,"src/keys.rs"),keys);
    await Bun.write(file,source);
    let previous:string|undefined;
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),cfg=hostCfg(arch,"linux");
      const idx=moduleIndex(base,out,cfg,new Map(),lib,[dep]);
      const target=idx.target(file),r=idx.resolver(file,target,()=>undefined,true);
      const emit=(s:string)=>bodyModule(rustTokens(s,true),r.recordIndex!(),r);
      const ts=emit(source);
      if(previous)expect(ts).toBe(previous);
      previous=ts;
      expect(ts).toContain("m.insert_key(k, k._0.get_u64(), v)");
      expect(ts).toContain("set.contains(k, k.ordinal)");
      expect(ts).toContain("NonZero as Nz");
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

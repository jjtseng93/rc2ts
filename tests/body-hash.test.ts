import {test,expect} from "bun:test";
import {mkdtempSync,rmSync,readFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";
import {hashPackage,collectionLibrary} from "./hash-package";

const source=`
use rustc_hash::{FxHashMap as Table,FxHashSet,FxBuildHasher};
pub fn create()->Table<u32,usize>{Table::default()}
pub fn by_builder()->Table<u32,usize>{Table::with_hasher(FxBuildHasher)}
pub fn empty()->FxHashSet<String>{Default::default()}
pub fn push(m:&mut Table<u32,usize>,k:u32,v:usize)->Option<usize>{m.insert(k,v)}
pub fn lookup(m:&Table<u32,usize>,k:u32)->Option<&usize>{m.get(&k)}
pub fn has(m:&Table<u32,usize>,k:u32)->bool{m.contains_key(&k)}
pub fn remove(m:&mut Table<u32,usize>,k:u32)->Option<usize>{m.remove(&k)}
pub fn at(m:&Table<u32,usize>,k:u32)->usize{m[&k]}
pub fn size(m:&Table<u32,usize>)->usize{m.len()}
pub fn reset(m:&mut Table<u32,usize>){m.clear();}
pub fn insert(s:&mut FxHashSet<String>,v:String)->bool{s.insert(v)}
pub fn contains(s:&FxHashSet<String>,v:&str)->bool{s.contains(v)}
pub fn delete(s:&mut FxHashSet<String>,v:&str)->bool{s.remove(v)}
pub fn inferred(k:u32,v:usize)->usize{let mut m=Table::default();m.insert(k,v);m[&k]}
pub fn deferred(k:u32,v:usize)->Table<u32,usize>{let mut m=Table::default();m.insert(k,v);m}
pub fn hinted(k:u32,v:usize)->usize{let mut m:Table<_,usize>=Table::default();m.insert(k,v);m.len()}
pub fn set_size(v:&str)->usize{let mut seen=FxHashSet::default();seen.insert(v);seen.len()}
pub fn by_ordinal(n:u32)->bool{let mut rows=FxHashSet::<u32>::default();rows.insert(n);rows.contains(&4)}
pub fn typed(k:u32)->bool{let mut rows:Table<u32,usize>=Default::default();rows.insert(k,0);rows.contains_key(&k)}
pub fn map_zero(k:u32)->usize{let mut rows=Table::<u32,usize>::default();rows.insert(k,1);rows.get(&k).copied().unwrap_or(0)}
pub fn lookup_text<'a>(t:&'a Table<String,usize>,k:&str)->Option<&'a usize>{t.get(k)}
pub fn later(k:&str)->bool{
    let mut keys=FxHashSet::default();
    let first=keys.contains(k);
    keys.insert(k);
    !first && keys.contains(k)
}
pub fn owned_later(k:&str,s:String)->bool{
    let mut table=Table::default();
    if table.contains_key(k) {return false;}
    table.insert(s,9u32);
    table.contains_key(k)
}
pub fn reference<'a>(t:&'a Table<&str,usize>,k:&str)->Option<&'a usize>{t.get(k)}
`;
const failures=[
  "pub fn no_key(k:&str)->bool{let keys=FxHashSet::default();keys.contains(k)}",
  "pub fn wrong_key(k:&str){let mut keys=FxHashSet::default();keys.contains(k);keys.insert(1u32);}",
  "pub fn wrong_ref(k:&str,s:&String){let mut keys=FxHashSet::default();keys.contains(k);keys.insert(s);}",
  "pub fn wrong_hint(k:usize,s:&str){let mut keys=FxHashSet::default();keys.contains(&k);keys.insert(s);}",
  "pub fn bad_key(m:&Table<u32,usize>,k:usize)->usize{m[&k]}",
  "pub fn bad_ref(m:&Table<u32,usize>,k:u32)->usize{m[k]}",
  "pub fn bad_write(m:&Table<u32,usize>,k:u32){m.insert(k,0);}",
  "pub fn bad_cmp(m:&Table<f32,u32>,k:f32)->bool{m.contains_key(&k)}",
  "pub fn bad_set(s:&mut FxHashSet<u32>,k:usize){s.insert(k);}",
  "pub fn bad_borrowed_string(t:&Table<&String,u8>,k:&str)->bool{t.contains_key(k)}",
  "pub fn bad_hint(){let m=Table::default();}",
  "pub fn bad_option(t:&Table<u32,Option<u8>>,k:u32)->Option<&Option<u8>>{t.get(&k)}",
  "pub fn bad_insert(t:&mut Table<u32,usize>,v:usize){t[&0u32]=v;}",
  "pub fn bad_custom<K>(t:&Table<K,u8>,k:&K)->bool{t.contains_key(k)}",
  "pub fn bad_tuple(t:&Table<(usize,u32),u8>,k:&(usize,u32))->bool{t.contains_key(k)}",
  "pub fn bad_value(){let mut m=Table::default();m.insert(1u32,2u8);m.insert(1u32,3u32);}",
  "pub fn bad_alias()->Table<u32,u8>{FxHashSet::default()}",
];
const entry=`
import {create,by_builder,empty,push,lookup,has,remove,at,size,reset,insert,contains,$delete,inferred,deferred,hinted,set_size,by_ordinal,typed,map_zero,lookup_text,reference,later,owned_later} from "./lib";
import {FxHashMap} from "@rc2ts/hash";
if(!later("🦀")||!owned_later("a","a")||owned_later("a","b"))throw Error("delayed key");
const t=create(),b=by_builder(),s=empty();
if(!b.is_empty()||push(t,1,0)!==null||lookup(t,1)!==0||!has(t,1)||has(t,2)||size(t)!==1)throw Error("new");
if(push(t,1,19)!==0||at(t,1)!==19||remove(t,1)!==19||remove(t,1)!==null||lookup(t,1)!==null)throw Error("replace");
let missing=false;try{at(t,1)}catch{missing=true}
if(!missing)throw Error("missing index");
push(t,2,21);reset(t);
if(size(t)!==0||!insert(s,"🦀")||insert(s,"🦀")||!contains(s,"🦀")||!$delete(s,"🦀")||contains(s,"🦀"))throw Error("set");
if(inferred(3,42)!==42||at(deferred(2,5),2)!==5||hinted(8,10)!==1||set_size("你好")!==1||!by_ordinal(4)||by_ordinal(5)||!typed(11)||map_zero(4)!==1)throw Error("inference");
const m=FxHashMap.default<string,number>();m.insert("雙",32);
if(lookup_text(m,"雙")!==32||reference(m,"單")!==null)throw Error("text");
`;
test("verified hash aliases use Rust key types and preserve occupied, empty and removed entries",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-body-hash-"));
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
      expect(ts).toContain("FxHashMap as Table");
      expect(ts).toContain("Table.with_hasher(FxBuildHasher)");
      expect(ts).toContain("let m: Table<u32, usize> = Table.default()");
      expect(ts).toContain("s.contains(v)");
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
    if(!Bun.env.RC2TS_REGISTRY){
      const lib=join(dep,"src/lib.rs");
      await Bun.write(lib,readFileSync(lib,"utf8").replace("HashMap<K,V,FxBuildHasher>","HashMap<K,V,Other>"));
      const idx=moduleIndex(base,join(dir,"invalid"),hostCfg(),new Map(),await collectionLibrary(dir),[dep]);
      const r=idx.resolver(file,idx.target(file),()=>undefined,true);
      expect(()=>bodyModule(rustTokens(source,true),r.recordIndex!(),r)).toThrow(/unsupported collection alias/);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

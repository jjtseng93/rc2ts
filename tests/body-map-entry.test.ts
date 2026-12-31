import {test,expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";
import {collectionLibrary,hashPackage} from "./hash-package";
import {HashMap} from "../src/host-hash";

const source=`use std::collections::{HashMap,BTreeMap};
use rustc_hash::FxHashMap as Table;
pub fn count(rows:&mut HashMap<u32,u32>,id:u32)->u32 {
    let n=rows.entry(id).or_insert(0);
    *n+=1;
    *n
}
pub fn first(rows:&mut HashMap<u32,u32>,id:u32,init:fn()->u32)->u32{
    *rows.entry(id).or_insert_with(init)
}
pub fn eager(rows:&mut HashMap<u32,u32>,id:u32,init:fn()->u32)->u32{
    *rows.entry(id).or_insert(init())
}
pub fn add(rows:&mut Table<String,Vec<u32>>,id:String,item:u32){
    rows.entry(id).or_default().push(item);
}
pub fn also(rows:&mut Table<String,Vec<u32>>,id:String,item:u32){
    rows.entry(id).or_insert_with(Vec::new).push(item);
}
pub fn bucket(rows:&mut BTreeMap<u32,Vec<u32>>,id:u32,item:u32){
    rows.entry(id).or_default().push(item);
}
pub fn mark(rows:&mut HashMap<u32,bool>,id:u32){
    *rows.entry(id).or_default()=true;
}
pub fn closure(rows:&mut HashMap<u32,u32>,id:u32,n:u32)->u32{
    *rows.entry(id).or_insert_with(||n)
}`;

test("lazy entry initializers install one slot only after successful evaluation",()=>{
  const map=HashMap.new<number,number>();
  expect(()=>map.entry(1).or_insert_with(()=>{throw Error("panic");})).toThrow("panic");
  expect(map.is_empty()).toBe(true);
  const slot=map.entry(1).or_insert(0);
  slot.value++;
  expect(map.entry(1).or_insert_with(()=>{throw Error("occupied");})).toBe(slot);
  expect(map.index(1)).toBe(1);
  expect(map.len()).toBe(1);
});
test("entry chains return mutable vector and scalar slots in order on both runtimes",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-entry-api-"));
  try{
    const base=join(dir,"app"),file=join(base,"src/lib.rs"),lib=await collectionLibrary(dir),dep=await hashPackage(dir);
    await Bun.write(join(base,"Cargo.toml"),'[package]\nname="app"\nedition="2024"\n[dependencies]\nrustc-hash="2.1.4"\n');
    await Bun.write(file,source);
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),idx=moduleIndex(base,out,hostCfg(arch,"linux"),new Map(),lib,[dep]);
      const target=idx.target(file),r=idx.resolver(file,target,()=>undefined,true);
      const emit=(s:string)=>bodyModule(rustTokens(s,true),r.recordIndex!(),r);
      const ts=emit(source);
      expect(ts).toContain("rows.entry(id).or_insert(0)");
      expect(ts).toContain("rows.entry(id).or_insert_with_fn(init)");
      expect(ts).toContain("rows.entry(id).or_insert_with(() => n)");
      expect(ts).toContain("rows.entry(id).or_default");
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[file,ts]]));
      const main=join(out,"main.ts"),cfg=join(out,"tsconfig.json");
      await Bun.write(main,`import {count,first,eager,add,also,mark,bucket,closure} from "./src/lib";
import {HashMap,BTreeMap,FxHashMap} from "@rc2ts/hash";
const rows=HashMap.new<number,number>(),flags=HashMap.new<number,boolean>();
const vectors=FxHashMap.default<string,number[]>(),tree=BTreeMap.new<number,number[]>();
let calls=0;
function init(){calls++;return 5;}
console.log(first(rows,1,init),first(rows,1,init),calls,eager(rows,1,init),calls);
console.log(count(rows,1),count(rows,2),count(rows,1),rows.index(1),closure(rows,3,7),closure(rows,3,12));
for(const v of [1,2,3]){
    add(vectors,"文字🍎",v);also(vectors,"文字🍎",v+10);bucket(tree,1,v);mark(flags,1);
}
const xs=vectors.index("文字🍎");
if(!Array.isArray(xs))throw TypeError("expected a native Vec");
console.log(xs.join(","),tree.index(1).join(","),flags.index(1));`);
      expect(auditProbe(dir,target,cfg).causes).toBe(0);
      const {probe,causes,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("5 5 1 5 2\n6 1 7 7 7 7\n1,11,2,12,3,13 1,2,3 true\n");
      }
      for(const bad of [
        source.replace("&mut HashMap","&HashMap"),
        source.replace("or_insert(0)","or_insert(true)"),
        source.replace("id:u32","id:u8"),
        source.replace("or_insert_with(init)","or_insert_with(init())"),
        source.replace("or_insert(0)","or_default(1)"),
        source.replace("or_default().push","or_insert_with(||true).push"),
        source.replace("or_insert_with(Vec::new)","or_insert_with(String::new)"),
        source.replace("*n+=1","n+=1"),
      ])expect(()=>emit(bad)).toThrow(SyntaxError);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

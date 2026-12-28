import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {HashMap} from "../src/hash-storage";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {DelayedMap,DelayedSet} from "../output/rustc_type_ir/src/data_structures/delayed_map";

const root=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_type_ir/src/data_structures/delayed_map";

test("delayed tables resolve std-backed aliases and preserve the entire cold paths",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-delay-"));
  try{
    const dep=join(dir,"rustc-hash-2.1.4");
    await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="rustc-hash"\nversion="2.1.4"\nedition="2021"\n');
    await Bun.write(join(dep,"src/lib.rs"),`use std::collections::{HashMap,HashSet};
      pub struct FxBuildHasher;
      pub type FxHashMap<K,V>=HashMap<K,V,FxBuildHasher>;
      pub type FxHashSet<V>=HashSet<V,FxBuildHasher>;`);
    const file=join(root,rel+".rs"),source=readFileSync(file,"utf8");
    const index=moduleIndex(root,dir,hostCfg(),new Map(),"../rust/library",[dep]);
    const dest=index.target(file),resolver=index.resolver(file,dest,()=>undefined,true);
    const run=(s:string)=>translate(s,dest,resolver);
    const ts=run(source);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    expect(run(source.replaceAll("DelayedMap","LazyMap").replace("32;","99;"))).toContain("class LazyMap");
    for(const [from,to] of [
      ["std::hash::Hash","other::Hash"],["derive(Debug)","derive(Unknown)"],
      ["32;","4294967296;"],["self.count >=","self.count >"],["self.count += 1","self.count += 2"],
      ["is_none()","is_some()"],["self.cold_insert(key, value)","self.cold_insert(value, key)"],
      ["self.cache.clear();",""],["&& self.cold_contains","|| self.cold_contains"]
    ]){
      expect(source).toContain(from);expect(()=>run(source.replace(from,to)),to).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("std hashbrown reserve and duplicate insertion preserve observable capacity across clear",()=>{
  for(const [width,bytes,min] of [[8,0,7],[8,1,7],[8,2,3],[16,0,14],[16,1,14],[16,2,7],[16,3,7],[16,4,3],[16,16,3]]){
    const m=HashMap.default<number,number>(bytes,width);
    m.reserve(0);expect(m.capacity()).toBe(0);
    m.reserve(1);expect(m.capacity()).toBe(min);
    m.reserve(7);expect(m.capacity()).toBe(Math.max(7,min));
    m.reserve(8);expect(m.capacity()).toBe(14);
    m.reserve(14);expect(m.capacity()).toBe(14);
    for(let i=0;i<14;i++)m.insert(i,i);
    expect(m.capacity()).toBe(14);
    expect(m.insert(3,99).is_none()).toBeFalse();
    expect(m.capacity()).toBe(28);
    expect(m.len()).toBe(14);
    m.reserve(15);expect(m.capacity()).toBe(56);
    m.clear();expect(m.capacity()).toBe(56);expect(m.len()).toBe(0);
    expect(()=>m.reserve(-1)).toThrow();
  }
});

test("default delay, zero cutoff, interned references and nested null payloads",()=>{
  const k={},m=DelayedMap.default<object,null>(),s=DelayedSet.default<object>();
  for(let i=0;i<32;i++){
    expect(m.insert(k,null)).toBeTrue();expect(m.get(k)).toBeNull();
    expect(s.insert(k)).toBeTrue();expect(s.contains(k)).toBeFalse();
  }
  expect(m.insert(k,null)).toBeTrue();expect(m.get(k)?.value).toBeNull();
  expect(m.insert(k,null)).toBeFalse();expect(m.get({})).toBeNull();
  expect(s.insert(k)).toBeTrue();expect(s.insert(k)).toBeFalse();
  const now=DelayedMap.default<number,number>(0);
  for(let i=0;i<28;i++){
    now.insert(i,i);expect(now.capacity()).toBe(i<3?3:i<7?7:i<14?14:28);
  }
  expect(()=>DelayedSet.default(-1)).toThrow();
});
test("JIT and Native AOT execute delayed inserts and reset the activation counter",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-cache-aot-"));
  try{
    for(const path of [rel]){
      const audit=auditProbe(dir,join(out,path+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"type-folder-cache-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual([
        "true true 0 0 null","true true false","3 3 1 true","false 7 3 9 false","0 7 null false","true 0 true false"
      ]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

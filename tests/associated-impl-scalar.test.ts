import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {join,relative} from "node:path";
import {tmpdir} from "node:os";
import {scalarTrait} from "../src/associated-impl-scalar";
import {moduleIndex} from "../src/modules";
import {rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {Unhasher} from "../output/rustc_data_structures/src/unhash";
import {buildProbe} from "./native-audit";

test("default scalar fields, standard trait methods and collection alias parameters stay typed",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-hasher-"));
  try{
    const root=join(import.meta.dir,"../compiler"),out=join(dir,"output");
    const file=join(root,"rustc_data_structures/src/unhash.rs"),index=moduleIndex(root,out),entry=index.target(file);
    const r=index.resolver(file,entry,()=>undefined,true),rs=readFileSync(file,"utf8");
    const run=(s:string,debug=true)=>scalarTrait(rustTokens(s,true),r.recordIndex!,debug);
    const ts=translate(rs,entry,r);
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
    expect(readFileSync(join(import.meta.dir,"../output",relative(out,entry)),"utf8")).toEndWith(ts);
    expect(ts).toContain("indexmap.IndexMap<K, V, BuildHasherDefault<Unhasher>>");
    expect(ts).toContain("#value: u64 = 0n;");
    expect(ts).toContain("debug_assert_eq(0n, this.#value,");
    expect(run(rs,false)).not.toContain("debug_assert_eq");
    expect(run(rs,false)).toContain("this.#value = value;");
    await Bun.write(entry,ts);
    await index.writePaths(new Map([[file,ts]]));
    const {causes,log}=buildProbe(dir,entry,join(out,"tsconfig.json"));
    expect(causes,log).toBe(0);
    for(const [before,after] of [
      ["std::hash::","other::hash::"],["indexmap::","other::"],["derive(Default)","derive(Clone)"],
      ["BuildHasherDefault<Unhasher>","BuildHasherDefault<K>"],["type UnhashSet<V>","type UnhashSet<V,T>"],
      ["impl Hasher","impl NotHasher"],["fn finish","fn lost"],["(&self)","(&mut self)"],
      ["-> u64","-> u32"],["fn write(","fn write_u64("],["_bytes: &[u8]","_bytes: &[u16]"],
      ["fn write_u64(&mut self","fn write_u64(&self"],["value: u64)","value: u32)"],
      ["self.value = value;","self.other = value;"],["self.value = value;","side_effect();"],
      ["use write_u64","use {}"],["debug_assert_eq!(0","debug_assert_eq!(true"],
    ]){
      expect(rs).toContain(before);
      expect(run(rs.replace(before,after)),after).toBeUndefined();
    }
    expect(run(rs)).toBeDefined();
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

test("renamed standard imports and a different defaultable record preserve source operations",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-scalar-"));
  try{
    const root=join(dir,"compiler"),out=join(dir,"output"),base=join(root,"scalars"),file=join(base,"src/lib.rs");
    await Bun.write(join(base,"Cargo.toml"),'[package]\nname="scalars"\nversion="0.1.0"\nedition="2021"\n');
    const rs=`use std::hash::{BuildHasherDefault as DefaultBuilder, Hasher as Engine};
use std::collections::{HashMap as NativeMap, HashSet as NativeSet};

pub type LabelLookup<Key, Value> = NativeMap<Key, Value, DefaultBuilder<Accumulator>>;
pub type ProcessedIdentifiers<Key> = NativeSet<Key, DefaultBuilder<Accumulator>>;

#[derive(Default)]
pub struct Accumulator {
    bits: u64,
    complete: bool,
}

impl Engine for Accumulator {
    fn finish(&self) -> u64 {
        self.bits
    }

    fn write(&mut self, _input: &[u8]) {
        unimplemented!("未實作 🧵");
    }

    fn write_u64(&mut self, next: u64) {
        debug_assert_eq!(false, self.complete, "不能重複 🌿");
        self.bits = next;
        self.complete = true;
    }
}`;
    await Bun.write(file,rs);
    const index=moduleIndex(root,out),entry=index.target(file),r=index.resolver(file,entry,()=>undefined,true);
    const ts=translate(rs,entry,r);
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
    expect(ts).toContain("type Hasher as Engine");
    expect(ts).toContain("class Accumulator implements Engine");
    expect(ts).toContain("this.#bits = next;");
    expect(ts).toContain("this.#complete = true;");
    await Bun.write(entry,ts);
    await index.writePaths(new Map([[file,ts]]));
    const {causes,log}=buildProbe(dir,entry,join(out,"tsconfig.json"));
    expect(causes,log).toBe(0);
    const {Accumulator}=await import(entry),a=Accumulator.default();
    expect(a.finish()).toBe(0n);
    a.write_u64(0n);
    expect(()=>a.write_u64(1n)).toThrow("不能重複 🌿");
    expect(()=>a.write([])).toThrow("未實作 🧵");
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("u64 precision and panic paths agree under JIT and native AOT",()=>{
  const value=Unhasher.default();
  expect(()=>value.write([])).toThrow("use write_u64");
  value.write_u64(1n);
  expect(()=>value.write_u64(2n)).toThrow("doesn't mix values");
  expect(value.finish()).toBe(1n);
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-u64-"));
  try{
    const entry=join(import.meta.dir,"associated-impl-scalar-aot.ts");
    const {probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const child=Bun.spawnSync(cmd,{cwd:dir});
      expect(child.exitCode,child.stderr.toString()).toBe(0);
      expect(child.stdout.toString()).toBe("true true\ntrue true true\ntrue 山🦊\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

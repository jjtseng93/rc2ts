import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";
import {DepKind,SerializedDepNodeIndex as I,panic,should_panic} from "../output/rustc_middle/src/dep_graph/serialized.api";
import {node_to_index_opt,fingerprint_hash} from "../output/rustc_middle/src/dep_graph/serialized.index";
import {build,item,Profile} from "./reverse-index-aot";
import * as suite from "../output/rustc_middle/src/dep_graph/serialized/tests";

const root=join(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
const id="rustc_middle/src/dep_graph/serialized",file=join(compiler,id+"/tests.rs"),target=join(output,id+"/tests.ts");
const read=(f:string)=>readFileSync(f,"utf8"),source=read(file);
test("the original three test clients plus reordered slots, a failed initializer and a retry",()=>{
  suite.reverse_index_distinguishes_hash_collisions();
  suite.reverse_index_side_effect_duplicates_use_the_last_index();
  suite.reverse_index_rejects_other_duplicate_nodes();
  const p=new Profile(),g=build(p);
  expect(DepKind.CompileCodegenUnit).toBe(5);
  expect(DepKind.SideEffect).toBe(2);
  expect(DepKind.NUM_VARIANTS).toBe(340);
  expect(fingerprint_hash(item(5n,6n).key_fingerprint)).toBe(11n);
  const first=item(5n,6n),repeat=item(5n,6n),other=g.nodes[1];
  g.nodes[1]=repeat;
  expect(()=>node_to_index_opt(g,first)).toThrow("DepNode: CompileCodegenUnit(5-6)");
  expect([p.started,p.dropped]).toEqual([1,1]);
  g.nodes[1]=other;
  expect(node_to_index_opt(g,repeat)).toBe(I.from_u32(0));
  expect(node_to_index_opt(g,other)).toBe(I.from_u32(1));
  expect(node_to_index_opt(g,item(7n,4n))).toBeNull();
  expect([p.started,p.dropped]).toEqual([2,2]);
  expect(()=>I.from_u32(0x80000000)).toThrow();
  expect(()=>should_panic(()=>panic("訊息🧪"),"不同")).toThrow("訊息🧪");
  should_panic(()=>panic("訊息🧪"),"🧪");
  expect(()=>should_panic(()=>{throw Error("not Rust")},"Rust")).toThrow("not Rust");
  if(false){
    // @ts-expect-error raw numbers are not serialized node indices
    g.reverse_index.nodes_by_kind[0]=1;
    // @ts-expect-error a packed fingerprint needs its pair
    node_to_index_opt(g,{kind:DepKind.SideEffect,key_fingerprint:7n});
  }
});
test("range checks and failure to fill a counted slot",()=>{
  const p=new Profile(),g=build(p),key=item(5n,6n);
  g.reverse_index.nodes_by_kind[1]=null;
  expect(()=>node_to_index_opt(g,key)).toThrow("counting sort");
  g.reverse_index.nodes_by_kind.length=0;
  expect(()=>node_to_index_opt(g,key)).toThrow("invalid node range");
  expect([p.started,p.dropped]).toEqual([2,2]);
});
test("merged JIT/native caller and projection entries",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-reverse-aot-"));
  try{
    for(const entry of [target,join(output,id+".api.ts"),join(output,id+".index.ts")])
      expect(auditProbe(dir,entry).causes).toBe(0);
    const caller=join(import.meta.dir,"reverse-index-aot.ts"),native=buildProbe(dir,caller);
    expect(native.causes,native.log).toBe(0);
    for(const command of [[process.execPath,caller],[native.probe]]){
      const p=Bun.spawnSync(command);
      expect(p.exitCode,p.stderr.toString()).toBe(0);
      expect(p.stdout.toString()).toBe("1 0 1 1\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);
test("source-derived query ordinals, table methods and fingerprint providers",async()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-reverse-"));
  try{
    const dep=join(work,"hashbrown-0.17.2");
    await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="hashbrown"\nversion="0.17.2"\nedition="2021"\n[features]\nnightly=[]\n');
    await Bun.write(join(dep,"src/lib.rs"),"mod table;pub mod hash_table{pub use crate::table::*;}");
    await Bun.write(join(dep,"src/table.rs"),`
      pub struct HashTable<T,A>{}
      pub enum Entry<'a,T,A>{Occupied(OccupiedEntry<'a,T,A>),Vacant(VacantEntry<'a,T,A>)}
      impl<T,A> HashTable<T,A>{
        pub fn with_capacity(capacity:usize)->Self{}
        pub fn find(&self,hash:u64,eq:impl FnMut(&T)->bool)->Option<&T>{}
        pub fn entry(&mut self,hash:u64,eq:impl FnMut(&T)->bool,hasher:impl Fn(&T)->u64,)->Entry<'_,T,A>{}
      }
      impl<'a,T,A> Entry<'a,T,A>{
        pub fn insert(self,value:T)->OccupiedEntry<'a,T,A>{
          match self{Entry::Occupied(mut entry)=>{*entry.get_mut()=value;entry} Entry::Vacant(entry)=>entry.insert(value),}
        }
      }`);
    const d="rustc_data_structures/src/";
    const pair=join(compiler,d+"fingerprint.rs"),fp=read(join(output,d+"fingerprint.ts"));
    const unhash=join(compiler,d+"unhash.rs"),uh=read(join(output,d+"unhash.ts"));
    const {targets}=sourceOptions(["--compiler-targets"]);
    for(const arch of ["arm64","x64"]){
      const db=moduleIndex(compiler,work,hostCfg(arch),new Map(),"../rust/library",[dep],undefined,undefined,undefined,targets);
      const to=db.target(file);
      const render=(s:string,code=fp)=>translate(s,to,db.resolver(file,to,f=>f===pair?code:f===unhash?uh:undefined,true));
      const ts=render(source);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(read(target)).toEndWith(ts);
      expect(render(source.replaceAll("single_kind_graph","single").replaceAll("duplicate","copy"))).toContain("single([copy,copy])");
      if(arch==="x64")continue;
      for(const [a,b] of [["nodes[0]","nodes[1]"],[".map(Some)",".map(None)"],
        ["CompileCodegenUnit","NotAKind"],["from_u32(1)","from_u32(4294967296)"],["&first","first"]]){
        expect(source).toContain(a);
        expect(()=>render(source.replace(a,b)),a).toThrow();
      }
      expect(()=>render(source,fp.replace("impl.Hash_forFingerprint","impl.Hash_ignored"))).toThrow();
    }
  }finally{rmSync(work,{recursive:true,force:true});}
},150_000);

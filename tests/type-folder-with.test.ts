import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {solverRegistry} from "./type-folder-fixture";
import {WithDepNode,WithDepNodeCache,impl} from "../output/rustc_middle/src/traits/cache";
import {cloneField} from "../src/collection-borrow";

const root=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_middle/src/traits/cache";

test("tracked maps retain the Clone derive, the key, the read dependency and guard lifetime",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-table-"));
  try{
    const libs=await solverRegistry(dir),index=moduleIndex(root,dir,hostCfg(),new Map(),"../rust/library",libs);
    const file=join(root,rel+".rs"),source=readFileSync(file,"utf8");
    const dest=index.target(file),resolver=index.resolver(file,dest,()=>undefined,true);
    const run=(s:string)=>translate(s,dest,resolver),ts=run(source);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    expect(ts).toContain("//! Cache for candidate selection.");
    await index.writePaths(new Map([[file,ts]]),true);
    expect(readFileSync(join(out,rel+".inputs.ts"),"utf8")).toEqual(readFileSync(join(dir,rel+".inputs.ts"),"utf8"));
    expect(run(source.replaceAll("WithDepNodeCache","ResultTable"))).toContain("interface ResultTable");
    for(const [from,to] of [
      ["derive(Debug, Clone","derive(Debug"],["borrow().clone()","borrow_mut().clone()"],
      ["?.get(tcx)","?.get(other)"],["get(key)?","get(other)?"],["cached_value.clone()","cached_value"],
      ["read_index(self.dep_node)","read_index(other)"],["dep_node, cached_value }","dep_node, bad }"],
      ["cached_value: T,","cached_value: T, other: bool,"],[".borrow_mut().insert",".borrow().insert"],
      ["Key: Eq + Hash","Key: Eq"],["use std::hash::Hash;","use bad::Hash;"]
    ]){
      expect(source).toContain(from);expect(()=>run(source.replace(from,to)),to).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("Clone copies the cached payload and synchronous borrows survive re-entry and unwind",()=>{
  let copies=0,read=0,fail=false;
  class Payload {
    constructor(public text:string){}
    clone(){
      copies++;
      if(fail)throw Error("clone failed");
      return new Payload(this.text);
    }
  }
  const cache=WithDepNodeCache.default<string,Payload>(),table=impl(cache);
  const tcx={dep_graph:{read_index(index:number){read+=index;}}};
  const invalid={dep_graph:{read_index(){table.get("missing",tcx);}}};
  table.insert("a",3,new Payload("👋"));
  expect(()=>table.get("a",invalid)).toThrow("lock was already held");
  expect(copies).toBe(0);
  const second=impl(WithDepNodeCache.clone(cache));
  expect(copies).toBe(1);
  expect(read).toBe(0);
  table.get("a",tcx)!.text="private clone";
  expect(table.get("a",tcx)!.text).toBe("👋");
  expect(read).toBe(6);
  fail=true;
  expect(()=>WithDepNodeCache.clone(cache)).toThrow("clone failed");
  expect(()=>table.get("a",tcx)).toThrow("clone failed");
  fail=false;
  table.insert("a",0,new Payload("new"));
  expect(table.get("a",tcx)!.text).toBe("new");
  expect(second.get("a",tcx)!.text).toBe("👋");
  expect(read).toBe(12);
  expect(()=>cloneField({})).toThrow("expected Clone");
  const data=new Payload("seed"),node=WithDepNode.new(2,data);
  expect(node.get(tcx)).not.toBe(data);
  const guard=cache.hashmap.borrow();
  expect(guard.get("a",v=>v.dep_node)).toBe(0);
  expect(()=>guard.clone()).toThrow("released lock");
});

test("Native and JIT carry WithDepNode through the global solver cache",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-tracked-aot-"));
  try{
    for(const suffix of [".ts",".inputs.ts"]){
      const r=auditProbe(dir,join(out,rel+suffix));expect(r.causes,r.log).toBe(0);
    }
    const entry=join(import.meta.dir,"type-folder-with-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const r=Bun.spawnSync(command);
      expect(r.exitCode,r.stderr.toString()).toBe(0);
      expect(r.stdout.toString().trim().split("\n")).toEqual(["true 0","🦀 6","other 🦀 14","ok 22","完成 29"]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

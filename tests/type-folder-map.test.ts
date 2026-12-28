import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {FxHashMap,VecLog} from "../src/linked";
import {SnapshotMap,impl,implFx,implMap,implSnapshotMap,implIndex,implRollback,type UndoLog} from "../output/rustc_data_structures/src/snapshot_map/mod";

const root=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_data_structures/src/snapshot_map";

// Only declarations and actions observed across the external crate boundary.
const undo=`
pub trait Rollback<T>{}
pub trait Snapshots<T>{}
pub trait UndoLogs<T>{}
pub struct Snapshot { undo_len: usize, }
pub struct VecLog<T> { log: Vec<T>, num_open_snapshots: usize, }
impl<T> VecLog<T> {
    fn default()->Self { VecLog { log:Vec::new(), num_open_snapshots:0, } }
    fn push(&mut self, undo:T) { self.log.push(undo); }
    fn clear(&mut self) { self.log.clear(); self.num_open_snapshots=0; }
    fn start_snapshot(&mut self)->Snapshot {
        self.num_open_snapshots+=1;
        Snapshot { undo_len:self.log.len(), }
    }
    fn assert_open_snapshot(&self,snapshot:&Snapshot) {
        assert!(self.log.len()>=snapshot.undo_len);
        assert!(self.num_open_snapshots>0);
    }
    fn rollback_to<R>(&mut self,values:impl FnOnce()->R,snapshot:Snapshot) {
        self.assert_open_snapshot(&snapshot);
        if self.log.len()>snapshot.undo_len {
            let mut values=values();
            while self.log.len()>snapshot.undo_len {values.reverse(self.log.pop().unwrap());}
        }
        self.num_open_snapshots-=1;
    }
    fn commit(&mut self,snapshot:Snapshot) {
        self.assert_open_snapshot(&snapshot);
        if self.num_open_snapshots==1 {assert!(snapshot.undo_len==0);self.log.clear();}
        self.num_open_snapshots-=1;
    }
}`;

test("snapshot impls and test methods resolve locked providers and fail closed on changes",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-snapshot-"));
  try{
    const dep=join(dir,"rustc-hash-2.1.4"),ena=join(dir,"ena-0.14.4");
    await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="rustc-hash"\nversion="2.1.4"\nedition="2021"\n');
    await Bun.write(join(dep,"src/lib.rs"),`use std::collections::HashMap;pub struct FxBuildHasher;
      pub type FxHashMap<K,V>=HashMap<K,V,FxBuildHasher>;`);
    await Bun.write(join(ena,"Cargo.toml"),'[package]\nname="ena"\nversion="0.14.4"\nedition="2021"\n');
    await Bun.write(join(ena,"src/lib.rs"),"pub mod undo_log;");
    await Bun.write(join(ena,"src/undo_log.rs"),undo);
    const file=join(root,rel,"mod.rs"),suite=join(root,rel,"tests.rs");
    const body=readFileSync(file,"utf8"),cases=readFileSync(suite,"utf8"),{targets}=sourceOptions(["--compiler-targets"]);
    const index=()=>moduleIndex(root,dir,hostCfg(),new Map(),"../rust/library",[dep,ena],undefined,undefined,undefined,targets);
    const graph=index(),target=graph.target(file),tests=graph.target(suite);
    const resolver=graph.resolver(file,target,()=>undefined,true);
    const render=(s:string)=>translate(s,target,resolver),ts=render(body);
    const run=(s:string,provider=ts)=>translate(s,tests,graph.resolver(suite,tests,d=>d===file?provider:undefined,true));
    const translated=run(cases);
    for(const [name,rs,result] of [["mod",body,ts],["tests",cases,translated]]){
      expect(similarity(rs,result)).toBeGreaterThanOrEqual(.6);
      expect(readFileSync(join(out,rel,name+".ts"),"utf8")).toEndWith(result);
      for(const line of rs.match(/\/\/[^\n]*/g)??[])expect(result).toContain(line);
    }
    expect(render(body.replaceAll("SnapshotMap","TrackedMap"))).toContain("function implTrackedMap");
    expect(run(cases.replaceAll("twenty-two","二十二🦀"))).toContain("二十二🦀");
    for(const [from,to] of [
      ["key.clone()","key"],["self.undo_log.clear();",""],["self.map.reverse(undo)","self.reverse(undo)"],
      ["UndoLog::Inserted(key)","UndoLog::Purged"],["self.insert(key, old_value);","self.remove(&key);"],
      ["FxHashMap;","HashMap;"],["derive(Clone)","derive(Unknown)"]
    ]){
      expect(body).toContain(from);expect(()=>render(body.replace(from,to)),to).toThrow();
    }
    expect(()=>run(cases.replace("map.insert","map.clone"))).toThrow();
    expect(()=>run(cases,ts.replace("self.map.reverse","self.reverse"))).toThrow();
    await Bun.write(join(ena,"src/undo_log.rs"),undo.replace("snapshot.undo_len==0","snapshot.undo_len==1"));
    expect(()=>translate(body,target,index().resolver(file,target,()=>undefined,true))).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("logged insert, remove, commit, clear, explicit rollback and borrowed replacement log",()=>{
  const s=SnapshotMap.default<number,string|null>(FxHashMap,VecLog);
  const map=implMap(s),tx=implSnapshotMap(s),read=implIndex(s);
  const start=tx.snapshot();
  expect(map.insert(42,null)).toBeTrue();
  expect(map.get(42)?.value).toBeNull();
  tx.commit(start);
  expect(()=>tx.commit(start)).toThrow("no open snapshot");
  const a=tx.snapshot();
  expect(map.insert(42,"🦀")).toBeFalse();
  const b=tx.snapshot();
  expect(map.remove(42)).toBeTrue();
  expect(map.remove(42)).toBeFalse();
  expect(()=>read.index(42)).toThrow();
  tx.rollback_to(a);
  expect(read.index(42)).toBeNull();
  expect(()=>tx.rollback_to(b)).toThrow("snapshot exceeds log length");
  map.clear();
  expect(s.undo_log.num_open_snapshots()).toBe(0);
  expect(()=>tx.rollback_to(a)).toThrow("no open snapshot");
  map.insert(2,"initial");
  expect(()=>tx.commit(tx.snapshot())).toThrow("nonempty root snapshot");
  const log=VecLog.default<UndoLog<number,string|null>>(),view=impl(s).with_log(log);
  const point=log.start_snapshot();
  implMap(view).insert(2,"changed");
  expect(read.index(2)).toBe("changed");
  const reverse=implRollback<number,string|null,ReturnType<typeof implFx<number,string|null>>,typeof log>(
    {map:implFx(view.map),undo_log:log,_marker:null});
  log.push({tag:"Purged"});
  log.rollback_to(()=>reverse,point);
  expect(read.index(2)).toBe("initial");
  expect(()=>FxHashMap.default<object,string>().insert({},"bad")).toThrow("scalar Copy key");
});

test("generated snapshot tests, nested transactions and rollback run in JIT and Native AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-snapshot-aot-"));
  try{
    for(const name of ["mod.ts","tests.ts"]){
      const r=auditProbe(dir,join(out,rel,name));expect(r.causes,r.log).toBe(0);
    }
    const entry=join(import.meta.dir,"type-folder-map-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const r=Bun.spawnSync(command);
      expect(r.exitCode,r.stderr.toString()).toBe(0);
      expect(r.stdout.toString().trim().split("\n")).toEqual([
        "true twenty-two","false thirty-three","true true null","twenty-two null 0"
      ]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

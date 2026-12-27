import {test,expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DenseBitSet,equalBits,IndexedRows,retainRows,U32} from "../src/collections";
import {similarity} from "../src/similarity";
import {buildProbe,auditProbe} from "./native-audit";

test("lazy filter counts share the cursor and retain preserves the unvisited suffix after a panic",()=>{
  const rows=[{id:0},{id:1},{id:2},{id:3}];
  const iter=new IndexedRows(rows,U32).iter_enumerated();
  let visits=0;
  const selected=iter.filter(([i,item])=>{visits++;return i===item.id&&i%2===0;});
  expect(visits).toBe(0);
  expect(selected.count()).toBe(2);
  expect(visits).toBe(4);
  expect(iter.filter_map(([i])=>i).collect()).toEqual([]);
  const keep=rows[1];
  expect(()=>retainRows(rows,item=>{
    if(item.id===2)throw Error("panic");
    return item.id!==0;
  })).toThrow("panic");
  expect(rows[0]).toBe(keep);
  expect(rows.map(item=>item.id)).toEqual([1,2,3]);
  const a=DenseBitSet.new_empty(33),b=DenseBitSet.new_empty(33);
  expect(()=>equalBits(a,DenseBitSet.new_empty(32))).toThrow();
  a.insert(32);
  expect(()=>equalBits(a,b)).toThrow();
  b.insert(32);
  expect(()=>equalBits(a,b)).not.toThrow();
});

test("return folding runs the real DFS, compacts the CFG and updates the cache in JIT and Native",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-fold-"));
  try{
    const root=join(import.meta.dir,".."),prefix="rustc_mir_transform/src";
    const output=join(root,"output",prefix),source=join(root,"compiler",prefix);
    const read=(name:string)=>Bun.file(join(output,name+".ts")).text();
    const unit="multiple_return_terminators";
    expect(similarity(await Bun.file(join(source,unit+".rs")).text(),await read(unit))).toBeGreaterThanOrEqual(.60);
    const helper=await Bun.file(join(source,"simplify.rs")).text();
    const start=helper.indexOf("pub(super) fn remove_dead_blocks("),end=helper.indexOf("#[inline]\nfn has_dummy_terminator",start);
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    expect(similarity(helper.slice(start,end),await read("simplify.dead"))).toBeGreaterThanOrEqual(.60);
    for(const name of [unit,unit+".imports","simplify.dead","simplify.imports"]){
      const {causes,log}=auditProbe(dir,join(output,name+".ts"));
      expect(causes,log).toBe(0);
    }
    const entry=join(import.meta.dir,"index-fold-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const run=Bun.spawnSync(command);
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      // Only duplicates of reachable, non-cleanup, empty unreachable
      // blocks collapse. A merged source loses its old attribution.
      expect(run.stdout.toString()).toBe(
        "FalseEdge 1 2 9 123\nReturn 9 123\nFalseEdge 3 3 9 123\nUnreachable 0 0\n"+
        "FalseEdge 1 2 9 123\nReturn 9 123\nFalseEdge 3 4 9 123\nUnreachable 9 123\nUnreachable 9 123\n"+
        "Goto 0 9 123\nGoto 1 9 123\nReturn 9 123\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

import {test,expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {IndexedRows,newtype_index} from "../src/collections";
import {instrument,onSpan,onSpanTransition} from "../src/flow";
import {buildProbe} from "./native-audit";

test("enumeration remains lazy and checks the one-past-the-end index",()=>{
  const rows=[{n:0},{n:3},{n:2}];
  const small=new IndexedRows(rows,newtype_index<number>(2));
  expect(()=>small.iter_enumerated()).toThrow(RangeError);
  let visited="";
  const seq=new IndexedRows(rows,newtype_index<number>(3)).iter_enumerated();
  const selected=seq.filter_map(([i,item])=>{
    visited+=String(i);
    return item.n===i?i:null;
  });
  expect(visited).toBe("");
  expect(selected.collect()).toEqual([0,2]);
  expect(visited).toBe("012");
  expect(selected.collect()).toEqual([]);
});

test("skip-all instrumentation emits no fields and closes spans on failure",()=>{
  const names:string[]=[],fields:string[]=[];
  const end=onSpanTransition((n,p)=>names.push(n+" "+p)),off=onSpan(e=>fields.push(e.field));
  try{
    expect(()=>instrument("🦀",()=>{throw Error("失敗");})).toThrow("失敗");
    expect(names).toEqual(["🦀 enter","🦀 exit"]);
    expect(fields).toEqual([]);
  }finally{off();end();}
});

test("translated dominance, back edges and early exits agree in JIT and Native",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-visitor-graph-"));
  try{
    const entry=join(import.meta.dir,"visitor-indexed-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const child=Bun.spawnSync(command);
      expect(child.exitCode,child.stderr.toString()).toBe(0);
      // 5 is unreachable, 6 has a call so it still receives a counter.
      // The second graph has cycles without a dominating successor.
      expect(child.stdout.toString()).toBe("2346 / 012\n / 0123\n02 / 012\n0123 / \n"+
        "run_pass.enter run_pass.exit ".repeat(4).trim()+"\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

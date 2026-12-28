import {test,expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {similarity} from "../src/similarity";
import {FnOnce,FxIndexMap} from "../src/collection-buckets";
import {buildProbe,auditProbe} from "./native-audit";

test("swap_remove updates the moved index and returns independent empty buckets",()=>{
  const map=new FxIndexMap<number,string[]>();
  for(const i of [1,2,3,4])map.entry(i).or_default().push(String(i));
  expect(map.swap_remove(2).unwrap_or_default()).toEqual(["2"]);
  expect(map.keys()).toEqual([1,4,3]);
  map.entry(4).or_default().push("🦀");
  expect(map.swap_remove(4).unwrap_or_default()).toEqual(["4","🦀"]);
  expect(map.keys()).toEqual([1,3]);
  map.swap_remove(4).unwrap_or_default().push("missing");
  expect(map.swap_remove(4).unwrap_or_default()).toEqual([]);
});

test("a throwing FnOnce is consumed before control enters its body",()=>{
  let runs=0;
  const f=FnOnce({direct:(_a:number,_b:number,_c:number)=>{runs++;throw Error("oops");}});
  expect(()=>f(1,2,3)).toThrow("oops");
  expect(()=>f(1,2,3)).toThrow("consumed FnOnce");
  expect(runs).toBe(1);
});

test("all callback adapters feed HIR with owned diagnostics, sessions and Debug fields",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-deferred-"));
  try{
    const root=join(import.meta.dir,"..");
    for(const path of ["rustc_errors/src/decorate_diag","rustc_hir/src/lints"]){
      const rs=await Bun.file(join(root,"compiler",path+".rs")).text();
      const out=join(root,"output",path+".ts"),ts=await Bun.file(out).text();
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.60);
      for(const comment of rs.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(comment);
      if(path.endsWith("decorate_diag")){
        expect(ts).toContain("LintId.of(lint)");
        expect(ts).toContain("this.map.swap_remove(id).unwrap_or_default()");
      }
      const audit=auditProbe(dir,out);
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"deferred-diagnostics-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString()).toBe("9,3 0\n診斷🦀\n同節點\n參數🌈\n第二\nDecorateDiagCompat\nDelayedLint\nlint_id\nid\nspan\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

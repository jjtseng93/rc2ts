import {test,expect} from "bun:test";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {mkdtempSync,rmSync} from "node:fs";
import {Iterator,ThinVec} from "../src/collections";
import type {Local} from "../output/rustc_middle/src/mir";
import {buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {add,block,run,term} from "./compact-cfg-aot";

test("the drop rewrite requires a verified control-flow reducer and keeps the pass name",async()=>{
  await verifyPass("remove_unneeded_drops",(source,gen)=>{
    expect(gen(source.replaceAll("RemoveUnneededDrops","BypassTrivialDrops"))).toContain("class BypassTrivialDrops");
    expect(gen(source.replaceAll("should_simplify","changed"))).toContain("if(changed)");
    for(const bad of [
      source.replace("ty.needs_drop","!ty.needs_drop"),
      source.replace("goto(target);","goto(START_BLOCK);"),
      source.replaceAll("simplify_cfg","remove_dead_blocks"),
      source.replace('optional(true)','optional(false)'),
    ])expect(()=>gen(bad)).toThrow();
  },"../rust/library");
},180_000);

test("drop glue, phase and preservation options govern the switch rewrite",()=>{
  const keep=[block("Drop",1,[],true),block("Return")];
  add(keep[0],true);
  expect(run(keep)).toEqual({shrinks:0,invalidated:true});
  expect(term(keep[0]).kind.tag).toBe("Drop");
  expect(keep[0].statements.len()).toBe(1);
  const single=[block("Return")];
  add(single[0],true);
  expect(run(single,"Built",false,true)).toEqual({shrinks:1,invalidated:false});
  expect(single[0].statements.is_empty()).toBe(true);
  for(const [phase,preserve] of [["Built",false],["Analysis",false],["Runtime",true],["Runtime",false]] as const){
    const table=[block("Drop",1),block("Goto",2),block("SwitchInt",0,[3,3]),block("Return")];
    const fold=phase==="Runtime"&&!preserve;
    expect(run(table,phase,preserve)).toEqual({shrinks:1,invalidated:true});
    expect(table.length).toBe(fold?1:2);
    expect(term(table[0]).kind.tag).toBe(fold?"Return":"SwitchInt");
    if(!fold)expect([...term(table[0]).cases]).toEqual([1,1]);
  }
  const loop=[block("Drop",1),block("Goto",2),block("Goto",1)];
  run(loop);
  expect(loop.length).toBe(2);
  expect(Number(term(loop[0]).current.target)).toBe(1);
  expect(Number(term(loop[1]).current.target)).toBe(1);
  const split=[block("Drop",1),block("SwitchInt",0,[2,3]),block("Return"),block("Unreachable")];
  run(split);
  expect(split.length).toBe(3);
  expect([...term(split[0]).cases]).toEqual([1,2]);
});

test("merged blocks retain statement order and transfer debug information across nops",()=>{
  const table=[block("Drop",1),block("Goto",2),block("Return")];
  const info=(i:number)=>({tag:"InvalidAssign" as const,data:i as Local});
  add(table[0]);add(table[1],true);add(table[2]);
  table[0].after_last_stmt_debuginfos.push(info(1));
  table[1].statements.first_mut()!.debuginfos.push(info(2));
  table[1].after_last_stmt_debuginfos.push(info(3));
  table[2].statements.first_mut()!.debuginfos.push(info(4));
  table[2].after_last_stmt_debuginfos.push(info(5));
  const first=table[0].statements.first_mut(),last=table[2].statements.first_mut();
  run(table);
  expect(table.length).toBe(1);
  expect(table[0].statements.as_slice()).toEqual([first!,last!]);
  expect(last?.debuginfos.as_slice()).toEqual([1,2,3,4].map(info));
  expect(table[0].after_last_stmt_debuginfos.as_slice()).toEqual([info(5)]);
});

test("the numeric iterator only reads through the mismatching value",()=>{
  const it=new Iterator([2,2,3,9,8]);
  expect(it.next_back()).toBe(8);
  expect(it.all_equal_value()).toBeNull();
  expect(it.next()).toBe(9);
  expect(it.count()).toBe(0);
  expect(new Iterator([]).all_equal_value()).toBeNull();
  expect(new Iterator([0,0]).all_equal_value()).toBe(0);
  const a=ThinVec.collect(["🦀"]),b=ThinVec.collect(["編譯器"]);
  a.reserve(1);
  expect(a.len()).toBe(1);
  a.append(b);
  expect(a.iter()).toEqual(["🦀","編譯器"]);
  expect(b.is_empty()).toBe(true);
  expect(()=>a.reserve(0xffffffff)).toThrow();
});

test("the graph pass, compaction and mixed MIR fixture run on JIT and Native",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-drop-graph-"));
  try{
    for(const name of ["../output/rustc_mir_transform/src/simplify.cfg.ts",
      "../output/rustc_mir_transform/src/remove_unneeded_drops.ts","compact-cfg-aot.ts"]){
      const file=join(import.meta.dir,name),native=buildProbe(dir,file);
      expect(native.causes,native.log).toBe(0);
      for(const cmd of [[process.execPath,file],[native.probe]]){
        const result=Bun.spawnSync(cmd,{cwd:dir});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe(name==="compact-cfg-aot.ts"?
          "Built 2 SwitchInt 0 1 true\nAnalysis 2 SwitchInt 0 1 true\nRuntime 1 Return 1 1 true\n2 1\n":"");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

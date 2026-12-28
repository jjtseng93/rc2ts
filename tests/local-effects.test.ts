import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {MaybeBorrowedLocals} from "../output/rustc_mir_dataflow/src/impls/borrowed_locals";
import type {Statement,Local} from "../output/rustc_mir_dataflow/src/impls/borrowed_locals.imports";
import {DenseBitSet} from "../src/collections";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";

test("untyped callers cannot silently pass tag-only or incompatible statement payloads",()=>{
  for(const kind of [{tag:"Assign"},{tag:"StorageDead"},{tag:"StorageDead",data:3},{tag:"Assign",data:{}},
    {tag:"Nop",StorageDead:3},{tag:"Unknown"},{}]){
    const input={kind} as unknown as Statement<unknown>;
    expect(()=>MaybeBorrowedLocals.gen_statement(DenseBitSet.new_empty<Local>(4),input)).toThrow(TypeError);
  }
});

test("clone_from resizes and copies the exact dense domain",()=>{
  const a=DenseBitSet.new_filled<number>(35),b=DenseBitSet.new_empty<number>(3);
  b.clone_from(a);b.kill(32);
  expect(a.contains(32)).toBe(true);
  expect(b.contains(32)).toBe(false);
  expect(b.contains(34)).toBe(true);
  b.clone_from(DenseBitSet.new_empty<number>(1));
  expect(b.is_empty()).toBe(true);
  expect(()=>b.kill(1)).toThrow(RangeError);
});

test("direct and indirect assignments, fake borrows, reborrows, drops and storage kills through Forward",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-borrowed-"));
  try{
    const root=join(import.meta.dir,".."),path="rustc_mir_dataflow/src/impls/borrowed_locals";
    const rs=await Bun.file(join(root,"compiler",path+".rs")).text();
    const ts=await Bun.file(join(root,"output",path+".ts")).text();
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.60);
    for(const comment of rs.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(comment);
    expect(ts).toContain("state.kill(local);");
    for(const unit of [path,path+".analysis",path+".api",path+".imports",
      "rustc_middle/src/mir/syntax.places.StatementKind.Rvalue.BorrowKind",
      "rustc_middle/src/mir/syntax.places.TerminatorKind"]){
      const audit=auditProbe(dir,join(root,"output",unit+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"local-effects-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      // Global collection ignores storage death, the per-location effect kills.
      expect(result.stdout.toString()).toBe("[1, 2, 4, 10, 31]\n[1, 4, 10, 31]\n[1, 4, 10, 31, 34]\n[1, 4, 10, 31, 34] [1, 4, 10, 31]\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},150000);

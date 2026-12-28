import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {slice_iter} from "../src/collection-slices";
import {outlives} from "../src/constraint-edges";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";

const root=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_infer/src/infer/lexical_region_resolve/indexed_edges",edges="rustc_infer/src/infer/region_constraints/mod.outlives";

test("reversed flat_map is lazy and reverses only the outer slice",()=>{
  const seen:number[]=[],input=[1,2,3],rows=slice_iter(input);
  const iter=rows.rev().flat_map(n=>{seen.push(n);return [n,-n];});
  expect(seen).toEqual([]);
  expect(iter.next().value).toBe(3);
  expect(iter.next().value).toBe(-3);
  expect(seen).toEqual([3]);
  expect([...iter]).toEqual([2,-2,1,-1]);
  expect([...rows.rev().rev().flat_map(n=>[n])]).toEqual(input);
});

test("constraint kinds, directed expansions and adjacency operations come from Rust",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-edges-"));
  try{
    const file=join(root,rel+".rs"),source=readFileSync(file,"utf8");
    const index=moduleIndex(root,dir,hostCfg());
    const dest=index.target(file),resolver=index.resolver(file,dest,()=>undefined,true);
    const run=(s:string)=>translate(s,dest,resolver);
    const ts=run(source);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    const ctx=resolver.recordIndex!(),owner=ctx.scope.find(["Constraint"])!.owner;
    const projected=outlives(ctx,owner),emitted=readFileSync(join(out,edges+".ts"),"utf8");
    expect(emitted).toEndWith(projected.ts);
    expect(similarity(projected.rust,emitted)).toBeGreaterThanOrEqual(.6);
    const src=owner.source();
    for(const key of ["iter_outlives","chain","VarSubVar","visible_for_leak_check"]){
      const implementations=src.implementations.map(d=>({...d,row:d.row.map(k=>k===key?"other":k)}));
      expect(()=>outlives(ctx,{...owner,source:()=>({...src,implementations})}),key).toThrow();
    }
    expect(run(source.replace(".rev()",""))).not.toContain(".rev()");
    expect(run(source.replace("c.sub.as_var()","c.sup.as_var()"))).toContain("out_edges.at(c.sup.as_var())");
    for(const [from,to] of [
      ["crate::infer::SubregionOrigin","unknown::SubregionOrigin"],["VarEqVar |","VarEqReg |"],
      ["VarSubReg =>","RegSubReg =>"],[".iter_outlives()",".iter()"],[".as_var()",".index()"],
      ["_| vec![]","_| vec![0]"],["EdgeDirection::In =>","EdgeDirection::Out =>"],
      ["unreachable!();","return;"],[".push(pair)",".push(origin)"]
    ]){
      expect(source).toContain(from);expect(()=>run(source.replace(from,to)),to).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("JIT and native AOT preserve the equality orientations, indices, origins and leak flags",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-region-index-"));
  try{
    for(const path of [rel,rel+".inputs",edges,edges+".inputs"]){
      const audit=auditProbe(dir,join(out,path+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"region-edges-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual([
        "0 0  10/0/1 11/0/0 15/2/1","0 1  11/0/0 推導🦀/2/2","0 2 -","1 0  11/0/0",
        "1 1  16/1/1 推導🦀/1/2 11/0/0 10/0/1","1 2 -","outside","short","max","direction"
      ]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

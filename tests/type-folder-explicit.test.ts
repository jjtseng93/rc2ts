import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {earlyBinder} from "../src/early-binder";
import {ExplicitClausesMap} from "../output/rustc_hir_analysis/src/outlives/explicit";
import type {DefId,Kind} from "../output/rustc_hir_analysis/src/outlives/explicit.types";
import {Context,target,source,other,alias} from "./type-folder-outlives-data";

const root=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_hir_analysis/src/outlives/explicit",helper="rustc_hir_analysis/src/outlives/utils";
const projection="rustc_type_ir/src/binder.early",types="rustc_type_ir/src/binder.iter";

test("explicit clauses reuse both predecessors and independently score the early binder",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-explicit-"));
  try{
    const index=moduleIndex(root,dir,hostCfg(),new Map(),"../rust/library");
    const tree=new Map<string,string>();
    function resolve(name:string){
      const file=join(root,name+".rs"),source=readFileSync(file,"utf8"),target=index.target(file);
      const resolver=index.resolver(file,target,key=>tree.get(key),true);
      return {resolver,source,file,run:(s:string)=>translate(s,target,resolver)};
    }
    const {resolver,source,file,run}=resolve(rel);
    expect(()=>run(source)).toThrow("complete required clauses");
    for(const name of ["rustc_type_ir/src/outlives",helper]){
      const d=resolve(name);
      tree.set(d.file,d.run(d.source));
    }
    const ts=run(source);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line.trimEnd());
    const context=resolver.recordIndex!(),p=earlyBinder(context);
    expect(similarity(p.rust,p.ts)).toBeGreaterThanOrEqual(.6);
    tree.set(file,ts);
    await index.writePaths(tree,true);
    for(const path of [rel+".types",projection,types]){
      expect(readFileSync(join(dir,path+".ts"),"utf8")).toEqual(readFileSync(join(out,path+".ts"),"utf8"));
    }
    const renamed=run(source.replaceAll("ExplicitClausesMap","ClauseCache").replaceAll("gen_clauses","all_clauses"));
    expect(renamed).toContain("new ClauseCache()");expect(renamed).toContain("of all_clauses.clauses");
    for(const [from,to] of [
      ["super::utils::*","super::utils::RequiredClauses"],["FxIndexMap<DefId","FxIndexMap<LocalDefId"],
      ["or_insert_with","or_insert"],["if def_id.is_local()","if !def_id.is_local()"],
      ["tcx.clauses_of","tcx.explicit_clauses_of"],["reg1.into()","reg2.into()"],
      ["TypeOutlives(OutlivesClause","RegionOutlives(OutlivesClause"],["skip_binder()","get()"],
      ["ty::ClauseKind::HostEffect(..)","ty::ClauseKind::Trait(_)"],["unreachable!()","panic!()"],
      ["bind_iter(","bind_unchecked("]
    ]){
      expect(source).toContain(from);expect(()=>run(source.replace(from,to)),to).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("the cache retains successful entries and never caches a compressed clause or rigid alias failure",()=>{
  class Id implements DefId{
    constructor(readonly krate:number,readonly index:number){}
    is_local(){return this.krate===0}
  }
  function entry(kind:Kind<unknown>,span:bigint){return {clause:{kind(){return {skip_binder:()=>kind}}},span}}
  class Env extends Context {
    calls=0;
    explicit_clauses_of(id:DefId){
      this.calls++;
      return {clauses:[id.index===1?entry({tag:"CompressedTrait"},0n):entry({tag:"TypeOutlives",data:{a:alias,b:target}},1n)]};
    }
    clauses_of(id:DefId){
      this.calls++;
      const first={tag:"RegionOutlives",data:{a:source,b:other}} as const;
      return {clauses:[entry(first,12n),entry(first,14n),entry({tag:"Trait"},16n)]};
    }
  }
  const map=ExplicitClausesMap.new(),cx=new Env();
  for(let i=0;i<2;i++){
    expect(()=>map.explicit_clauses_of(cx,new Id(0,1))).toThrow();
    expect(()=>map.explicit_clauses_of(cx,new Id(0,2))).toThrow("assertion failed");
  }
  const view=map.explicit_clauses_of(cx,new Id(0xffffffff,1));
  expect(view.value.iter().map(e=>e.value)).toEqual([12n]);
  expect(map.explicit_clauses_of(cx,new Id(0xffffffff,1))).toBe(view);
  expect(map.explicit_clauses_of(cx,new Id(1,0xffffffff))).not.toBe(view);
  for(const bad of [-1,1.1,2**32])expect(()=>map.explicit_clauses_of(cx,new Id(1,bad))).toThrow(RangeError);
  expect(cx.calls).toBe(6);
});

test("JIT and Native execute both query paths, collected type components and binder assertions",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-explicit-aot-"));
  try{
    for(const name of [rel,rel+".types",projection,types]){
      const r=auditProbe(dir,join(out,name+".ts"));expect(r.causes,r.log).toBe(0);
    }
    const entry=join(import.meta.dir,"type-folder-explicit-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const r=Bun.spawnSync(command);
      expect(r.exitCode,r.stderr.toString()).toBe(0);
      expect(r.stdout.toString().trim().split("\n")).toEqual(["7n 🦀7 1 0","7n 🦀7 1 0","11n 🦀9 1 1","rigid 2","rigid 3"]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

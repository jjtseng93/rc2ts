import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {MapFilters} from "../src/collection-filter-pair";
import {push_outlives_components,type Component} from "../output/rustc_type_ir/src/outlives";
import {ty,smallvec,type Arg,type Args,type Kind,type TypeVisitor} from "../output/rustc_type_ir/src/outlives.types";

const root=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_type_ir/src/outlives";

test("collecting visitors consume real type discriminants and keep all source comments",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-components-"));
  try{
    const index=moduleIndex(root,dir,hostCfg(),new Map(),"../rust/library");
    const file=join(root,rel+".rs"),source=readFileSync(file,"utf8");
    const dest=index.target(file),resolver=index.resolver(file,dest,()=>undefined,true);
    const run=(s:string)=>translate(s,dest,resolver),ts=run(source);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line.trimEnd());
    await index.writePaths(new Map([[file,ts]]),true);
    for(const suffix of ["outlives.types","unnormalized.constructors","visit.visitor","visit.inputs"]){
      const path="rustc_type_ir/src/"+suffix+".ts";
      expect(readFileSync(join(dir,path),"utf8")).toEqual(readFileSync(join(out,path),"utf8"));
    }
    const renamed=source.replaceAll("OutlivesCollector","Collector").replaceAll("push_outlives_components","collect_terms");
    expect(run(renamed)).toContain("new Collector(");
    expect(run(renamed)).toContain("function collect_terms<");
    for(const [from,to] of [
      ["crate::inherent","crate::wrong"],["smallvec::{","data::{"],["derive_where(Debug","derive_where(Clone"],
      ["Component<I>>),","Region<I>>),"],["!self.visited.insert","self.visited.insert"],
      ["ty::CoroutineWitness(..)","ty::Infer(_)"],["resume_ty()","return_ty()"],
      ["ty::GenericArgKind::Lifetime","ty::GenericArgKind::Const"],["!alias_ty.has_escaping","alias_ty.has_escaping"],
      ["ty::Bool","ty::Uint"],["!lt.is_bound()","lt.is_bound()"],["ty::Bivariant","ty::Covariant"],
      ["ty::AliasTyKind::Free","ty::AliasTyKind::Opaque"],["skip_norm_wip","skip_normalization"],
      ["c.no_bound_vars()","c.skip_binder()"],["c.as_type_outlives_clause()","c.as_trait_clause()"]
    ]){
      expect(source).toContain(from);expect(()=>run(source.replace(from,to)),to).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("shallow function lifetimes are skipped while nested free regions and constants are visited",()=>{
  class Cx {
    declare readonly Ty:Term;
    declare readonly Region:{is_bound():boolean;kind():{tag:0|1;node:number}};
    declare readonly AliasTy:never;
    declare readonly Clauses:Term;
    declare readonly ParamTy:{id:number};
    declare readonly DefId:{index:number};
    declare readonly ErrorGuaranteed:object;
    opt_alias_variances(){return null}
    item_self_bounds():never{throw Error("unexpected query")}
  }
  class Term {
    constructor(readonly k:Kind<Cx>){}
    kind(){return this.k}
    visit_with(v:TypeVisitor<Cx>){v.visit_ty(this)}
    super_visit_with(v:TypeVisitor<Cx>){
      for(const bound of [true,false]){
        const r={is_bound:()=>bound,kind:()=>bound?{tag:1 as const,node:1}:{tag:0 as const,node:0}};
        v.visit_region(r);
      }
    }
  }
  const region=new Term({tag:ty.Ref}),param=new Term({tag:ty.Param,p:{id:1}});
  const children:Arg<Cx>[]=[
    {kind:()=>({tag:ty.GenericArgKind.Lifetime}),visit_with(){throw Error("ignored lifetime")}},
    {kind:()=>({tag:ty.GenericArgKind.Type}),visit_with(v){region.visit_with(v)}},
    {kind:()=>({tag:ty.GenericArgKind.Const}),visit_with(v){param.visit_with(v)}}
  ];
  const args:Args<Cx>={
    iter(){return children},
    as_closure(){throw Error("unexpected closure")},
    as_coroutine(){throw Error("unexpected coroutine")},
    as_coroutine_closure(){throw Error("unexpected coroutine closure")}
  };
  const fn=new Term({tag:ty.FnDef,args:{no_bound_vars:()=>({unwrap:()=>args})}}),out=smallvec<Component<Cx>>();
  push_outlives_components(new Cx(),fn,out);
  expect(out.data.map(c=>c.tag)).toEqual(["Region","Param"]);
  expect(out.data[1]).toEqual({tag:"Param",param:{id:1}});
});

test("a lazy map can retain zero after a failed filter and stop before the next item",()=>{
  let n=0;
  const items=new MapFilters({next:()=>n<4?n++:null});
  const values=items.map(t=>t-1).filter_map(t=>t<0?null:t).map(t=>t);
  expect(n).toBe(0);
  expect(values.next()).toBe(0);expect(n).toBe(2);
  expect([...values]).toEqual([1,2]);
});

test("JIT and native AOT walk a cyclic graph, nested escaping alias, coroutine, placeholder and lazy bounds",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-collector-aot-"));
  try{
    for(const name of [rel,rel+".types"]){
      const r=auditProbe(dir,join(out,name+".ts"));expect(r.causes,r.log).toBe(0);
    }
    const entry=join(import.meta.dir,"type-folder-collector-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const r=Bun.spawnSync(command);
      expect(r.exitCode,r.stderr.toString()).toBe(0);
      expect(r.stdout.toString().trim().split("\n")).toEqual([
        "Param 0","UnresolvedInferenceVariable 0","EscapingAlias 1","Placeholder 0","Alias 0","Region 0","0","0 1","0 4","5"
      ]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {insert_outlives_clause as insert,RequiredClauses} from "../output/rustc_hir_analysis/src/outlives/utils";
import {GenericArgKind as G,type GenericArg,type Region,type TyCtxt,type Ty} from "../output/rustc_hir_analysis/src/outlives/utils.types";
import {ty,type Kind} from "../output/rustc_type_ir/src/outlives.types";

const root=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_hir_analysis/src/outlives/utils",provider="rustc_type_ir/src/outlives";
test("required clauses must be backed by a translated visitor and complete match arms",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-required-"));
  try{
    const index=moduleIndex(root,dir,hostCfg(),new Map(),"../rust/library");
    const file=join(root,rel+".rs"),source=readFileSync(file,"utf8"),target=index.target(file);
    const dep=join(root,provider+".rs"),tsDep=index.target(dep),tree=new Map<string,string>();
    const resolver=index.resolver(file,target,key=>tree.get(key),true);
    const run=(s:string)=>translate(s,target,resolver);
    expect(()=>run(source)).toThrow("complete component visitor");
    tree.set(dep,translate(readFileSync(dep,"utf8"),tsDep,index.resolver(dep,tsDep,()=>undefined,true)));
    const ts=run(source);
    tree.set(file,ts);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line.trimEnd());
    await index.writePaths(tree,true);
    for(const path of [rel,provider]){
      expect(readFileSync(join(dir,path+".types.ts"),"utf8")).toEqual(readFileSync(join(out,path+".types.ts"),"utf8"));
    }
    expect(run(source.replaceAll("insert_outlives_clause","register_pair"))).toContain("register_pair(tcx, component.region.into()");
    expect(run(source.replace("not using infcx","未知🦀"))).toContain('bug("未知🦀")');
    expect(run(source.replace("ReStatic => false","ReStatic => true"))).toContain("case ty.ReStatic: return true");
    for(const [from,to] of [
      ["rustc_middle::ty::outlives","other::ty::outlives"],["FxIndexMap<","Vec<"],["!is_free_region","is_free_region"],
      ["r.into()","arg"],["alias_ty.to_ty(tcx, is_rigid)","alias_ty.to_ty(tcx, false)"],
      ["or_insert(span)","or_insert(0)"],["GenericArgKind::Const","GenericArgKind::Lifetime"],
      ["Component::Param","Component::Region"],["ty::ReLateParam","ty::ReVar"],["span_bug!(span","span_bug!(unused"]
    ]){
      expect(source).toContain(from);expect(()=>run(source.replace(from,to)),to).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("only free regions form keys and impossible inference states retain diagnostics",()=>{
  type I=TyCtxt<unknown>;
  class Ctx {
    declare readonly Region:I["Region"];
    declare readonly AliasTy:I["AliasTy"];
    declare readonly ParamTy:I["ParamTy"];
    declare readonly DefId:object;
    declare readonly ErrorGuaranteed:object;
    declare readonly Ty:I["Ty"];
    declare readonly Clauses:I["Clauses"];
    opt_alias_variances(){return null}
    item_self_bounds():never{throw Error("unexpected query")}
  }
  const cx:I=new Ctx(),map:RequiredClauses<unknown>=RequiredClauses.default();
  function region(tag:0|1|2|3|4|5|6):Region<unknown>{
    const packed:GenericArg<unknown>={kind:()=>({tag:G.Lifetime,r:lt}),has_rigid_aliases:()=>false};
    const lt:Region<unknown>={kind:()=>({tag,node:0}),debug:()=>"區域🌏",is_bound:()=>tag===1,into:()=>packed};
    return lt;
  }
  function type(k:Kind<I>){
    const arg:GenericArg<unknown>={kind:()=>({tag:G.Type,ty:t}),has_rigid_aliases:()=>k.tag===ty.Alias&&k.is_rigid===0};
    const t:Ty<unknown>={kind:()=>k,into:()=>arg,visit_with(v){v.visit_ty(t)},super_visit_with(){throw Error("unexpected subtree")}};
    return arg;
  }
  const early=region(0),other=region(0);
  for(const tag of [1,3] as const){
    insert(cx,early.into(),region(tag),1n,map);
    insert(cx,region(tag).into(),early,1n,map);
  }
  for(const tag of [2,4,5,6] as const)expect(()=>insert(cx,region(tag).into(),early,2n,map)).toThrow("區域🌏");
  insert(cx,{kind:()=>({tag:G.Const}),has_rigid_aliases:()=>false},early,1n,map);
  expect(()=>insert(cx,type({tag:ty.Placeholder,p:{}}),early,33n,map)).toThrow("at span 33");
  expect(()=>insert(cx,type({tag:ty.Infer,infer_ty:{}}),early,4n,map)).toThrow("not using infcx");
  expect(map.iter()).toEqual([]);
  for(const [a,b,n] of [[early,other,1n],[other,early,2n],[early,early,3n],[early,other,4n]] as const)insert(cx,a.into(),b,n,map);
  expect(map.iter().map(e=>e.value)).toEqual([1n,2n,3n]);
});

test("JIT and Native AOT execute interning, recursion and type collector together",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-required-aot-"));
  try{
    for(const name of [rel,rel+".types"]){
      const r=auditProbe(dir,join(out,name+".ts"));expect(r.causes,r.log).toBe(0);
    }
    const entry=join(import.meta.dir,"type-folder-required-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const r=Bun.spawnSync(command);
      expect(r.exitCode,r.stderr.toString()).toBe(0);
      expect(r.stdout.toString().trim().split("\n")).toEqual(["0 🦀7 1n","1 🦀7 1n","1 🦀7 1n","0 🦀9 3n"]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

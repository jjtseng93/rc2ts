import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {IndexSet,slice_iter,swap_slice} from "../src/collections";
import {auditProbe,buildProbe} from "./native-audit";
import {passSources} from "./pass-sources";
import {Parameter,parameters_for} from "../output/rustc_hir_analysis/src/constrained_generic_params";
import type {Ty,TyCtxt} from "../output/rustc_hir_analysis/src/@constrained_generic_params";

const root=resolve(import.meta.dir,".."),src=join(root,"compiler");
const name="rustc_hir_analysis/src/constrained_generic_params",file=join(src,name+".rs");

test("constraint collectors preserve the visitor, nested alias guards and each call to the worklist",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-parameter-walk-"));
  try{
    const deps=await passSources(dir);
    const macros=join(deps[0],"src/macros.rs");
    await Bun.write(macros,readFileSync(macros,"utf8").replaceAll("trace","debug").replaceAll("TRACE","DEBUG"));
    await Bun.write(join(deps[1],"src/lib.rs"),"pub type FxHashSet<T> = std::collections::HashSet<T,FxBuildHasher>; pub struct FxBuildHasher;");
    const rs=readFileSync(file,"utf8"),targets=sourceOptions(["--compiler-targets"]).targets;
    for(const arch of ["arm64","x64"] as const){
      const index=moduleIndex(src,join(dir,arch),hostCfg(arch),new Map(),"../rust/library",deps,undefined,undefined,undefined,targets);
      const target=index.target(file),run=(text:string)=>translate(text,target,index.resolver(file,target,()=>undefined,true));
      const ts=run(rs);
      expect(readFileSync(join(root,"output",name+".ts"),"utf8")).toEndWith(ts);
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
      for(const line of rs.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
      const changed=run(rs.replaceAll("ParameterCollector","收集器").replaceAll("Parameter","參數")
        .replaceAll("setup_constraining_clauses","求解").replace("unexpected free alias type","未展開 🦀 @key")
        .replace("projection.term, false","projection.term, true"));
      expect(changed).toContain("class 收集器");
      expect(changed).toContain("參數.from(");
      expect(changed).toContain("求解(tcx, clauses");
      expect(changed).toContain("未展開 🦀 @key");
      expect(changed).toContain("projection.term, true");
      for(const [a,b] of [
        ["ty::EarlyParamRegion","ty::LateParamRegion"],["param.index","param.name"],
        ["t.super_visit_with(self)","t.visit_with(self)"],["ty::Opaque","ty::Inherent"],
        ["!impl_trait_ref.is_some_and","impl_trait_ref.is_some_and"],["ty::ReEarlyParam(data)","ty::ReVar(data)"],
        ["i += 1","i += 2"],["clauses.swap(i, j)","clauses.swap(i, i)"],
        ["input_parameters.contains(p)","input_parameters.remove(p)"],["FxHashSet;","HashSet;"],
      ]){
        expect(rs).toContain(a);
        expect(()=>run(rs.replace(a,b))).toThrow();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("u32 tuple identity, short circuiting and an unexpanded free alias",()=>{
  const x=new Parameter(0xffffffff),s=IndexSet.collect([x],v=>v._0);
  expect(s.insert(Parameter.from({index:0xffffffff}))).toBe(false);
  expect(()=>new Parameter(0x1_0000_0000)).toThrow();
  const order:number[]=[],a=[1,2,3];
  expect(slice_iter(a).rev().all(n=>{order.push(n);return n>2;})).toBe(false);
  expect(order).toEqual([3,2]);
  expect(()=>swap_slice(a,0,3)).toThrow();
  expect(a).toEqual([1,2,3]);
  const input:Ty<void>={
    kind(){return {tag:"Alias",kind:{tag:"Free"}};},
    visit_with(visitor){visitor.visit_ty(this);},
    super_visit_with(){throw Error("invalid descent");},
  };
  const cx:TyCtxt<void>={expand_free_alias_tys(v){return v;}};
  expect(()=>parameters_for(cx,input,false)).toThrow("unexpected free alias type");
});

test("trait exclusion, out-of-order dependency chain, unready cycles and copied clauses in JIT and AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-parameter-native-"));
  try{
    const audit=auditProbe(dir,join(root,"output",name+".ts"));
    expect(audit.causes,audit.log).toBe(0);
    const entry=join(import.meta.dir,"parameter-walk-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command,{cwd:dir});
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual([
        "0,8,9","0 1,8,9,10 2","false true",
        "13,12,99,14,11,16,15 true false","11,12,13,14,99,16,15 true false"
      ]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {derefState} from "../src/autoderef-steps";
import {PairRows,zip_iter as iter} from "../src/collection-zip";
import {impl} from "../output/rustc_hir_typeck/src/autoderef";
import {AutoderefKind} from "../output/rustc_hir_analysis/src/autoderef.state";
import {InferOk,PredicateObligations,type Ty} from "../output/rustc_hir_typeck/src/autoderef.types";

const root=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_hir_typeck/src/autoderef",dep="rustc_hir_analysis/src/autoderef";
const emitted=[rel,rel+".types",dep+".inputs",dep+".state"];

test("the dereference impl validates imports, shift, chained target and inference state",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-deref-"));
  try{
    const index=moduleIndex(root,dir,hostCfg(),new Map(),"../rust/library");
    const file=join(root,rel+".rs"),source=readFileSync(file,"utf8");
    const dest=index.target(file),resolver=index.resolver(file,dest,()=>undefined,true);
    const run=(s:string)=>translate(s,dest,resolver),ts=run(source);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    const ctx=resolver.recordIndex!(),state=derefState(ctx);
    expect(similarity(state.rust,state.ts)).toBeGreaterThanOrEqual(.6);
    await index.writePaths(new Map([[file,ts]]),true);
    for(const name of emitted.slice(1)){
      expect(readFileSync(join(dir,name+".ts"),"utf8")).toEqual(readFileSync(join(out,name+".ts"),"utf8"));
    }
    const owner=ctx.scope.find(["Autoderef"])!.owner,src=owner.source();
    for(const key of ["deeply_resolve_ignoring_regions","at_start","cur_ty","final_ty","steps","span"]){
      const implementations=src.implementations.map(d=>({...d,row:d.row.map(k=>k===key?"unknown":k)}));
      const wrong={...owner,source:()=>({...src,implementations})};
      const scope={...ctx.scope,find(path:string[]){
        const b=ctx.scope.find(path);
        return b&&b.owner===owner?{...b,owner:wrong}:b;
      }};
      expect(()=>derefState({...ctx,scope}),key).toThrow();
    }
    expect(run(source.replaceAll("try_overloaded_deref","deref_method").replaceAll("targets","targets_2"))).toContain("this.deref_method(");
    for(const [from,to] of [
      ["itertools::Itertools","another::Itertools"],["PlaceOp::Deref","PlaceOp::Index"],
      ["self.param_env","self.other"],[".skip(1)",".skip(0)"],[".final_ty()",".base_ty()"],
      ["zip_eq","zip"],["obligations.extend(o)","drop(o)"],["ty::Ref","ty::Slice"],
      ["DerefAdjustKind::Builtin","DerefAdjustKind::Pin"],["kind: Adjust::Deref","kind: Adjust::Borrow"]
    ]){
      expect(source).toContain(from);expect(()=>run(source.replace(from,to)),to).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("zip_eq evaluates maps lazily in lockstep and rejects both length mismatches",()=>{
  const p=new PairRows<[string,number]>(),trace:string[]=[];
  p.push("🌐",1);p.push("🦀",2);
  const rhs=(n:number)=>p.iter().skip(n).map(i=>{trace.push(i.first);return i.first}).chain(iter.once("結尾"));
  const list=(n:number)=>p.iter().map(i=>{trace.push(String(i.second));return i.second}).zip_eq(rhs(n)).map((i,j)=>i+j);
  const work=list(1);
  expect(trace).toEqual([]);
  expect(work.collect()).toEqual(["1🦀","2結尾"]);
  expect(trace).toEqual(["1","🦀","2"]);
  for(const skip of [0,4])expect(()=>list(skip).collect()).toThrow("unequal lengths");
  expect(()=>rhs(-1)).toThrow(RangeError);
});

test("failed overloads fall back to Builtin, registering all successful obligations in source order",()=>{
  const a:Ty<unknown>={kind:()=>({tag:"Adt"})},b:Ty<unknown>={kind:()=>({tag:"Str"})};
  const c:Ty<unknown>={kind:()=>({tag:"Ref",mutbl:0})},z:Ty<unknown>={kind:()=>({tag:"Bool"})};
  const f=new impl({
    body_def_id:{local_def_index:7},param_env:{},
    deeply_resolve_ignoring_regions(t:Ty<unknown>){return t},
    try_overloaded_place_op(_:bigint,t:Ty<unknown>){
      if(t===a)return null;
      const obligations=PredicateObligations.new();
      obligations.push(t);
      return new InferOk({sig:{output:()=>t}},obligations);
    },
    register_infer_ok_obligations<T>(v:InferOk<unknown,T>){
      expect([...v.obligations.iter()]).toEqual([b,c]);
      return v.value;
    }
  });
  const state=f.autoderef(51n,a);
  for(const t of [a,b,c])state.state.steps.push(t,AutoderefKind.Overloaded);
  state.state.cur_ty=z;
  const steps=f.adjust_steps(state);
  expect(steps.map(s=>s.target)).toEqual([b,c,z]);
  expect(steps.map(s=>s.kind.deref.tag)).toEqual([0,0,1]);
  expect(steps[2].kind.deref.node).toEqual({mutbl:0,span:51n});
});

test("JIT and native AOT consume empty, builtin and mixed overloaded steps",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-deref-aot-"));
  try{
    for(const name of emitted){
      const r=auditProbe(dir,join(out,name+".ts"));expect(r.causes,r.log).toBe(0);
    }
    const entry=join(import.meta.dir,"type-folder-deref-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const r=Bun.spawnSync(command);
      expect(r.exitCode,r.stderr.toString()).toBe(0);
      expect(r.stdout.toString().trim().split("\n")).toEqual(["0","Int 0","2","Adt 0 0n","Bool 1 99n","Bool 0 0n"]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

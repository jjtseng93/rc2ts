import {Batch,Life,Variable,Constant,Env,verifyProbes} from "./infer-snapshot-probe";
import {fudge,impl as snapshots} from "../output/rustc_infer/src/infer/snapshot/mod";
import {InferTy,Ok} from "../output/rustc_infer/src/infer/resolve.inputs";
import {IndexKey} from "../src/snapshot";
import {onSpanTransition} from "../src/host-spans";
import {test,expect} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {Tag,captureDebug} from "../src/snapshot";
import {intoVariants} from "../src/undo-enum";
import {auditProbe,buildProbe} from "./native-audit";
import {passSources} from "./pass-sources";
import {direct,inner,verify} from "./infer-snapshot-aot";
import {impl,impl_from,rollback_to} from "../output/rustc_infer/src/infer/snapshot/undo_log";

const root=join(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
const read=(file:string)=>readFileSync(file,"utf8");
const path="rustc_infer/src/infer/snapshot/undo_log",file=join(compiler,path+".rs");
const source=read(file),entry=join(output,path+".ts"),code=read(entry);

test("all From cases, mixed reverse order, tail queries and mutable log cells survive a nested commit and rollback",()=>{
  expect(similarity(source,code)).toBeGreaterThanOrEqual(.6);
  for(const line of source.match(/\/\/[^\n]*/g)??[])expect(code).toContain(line);
  const traces:{pattern:string;args:unknown[]}[]=[];
  captureDebug(traces);
  try{verify();}finally{captureDebug();}
  expect(traces.map(t=>t.args[0])).toEqual([2,0,1,0]);
  const self=inner([]),log=self.undo_log,view=impl(log);
  const item={rust_type:"region_constraints::UndoLog" as const,value:"測試"};
  log.push(item,{from(){throw Error("closed conversion");}});
  log.extend([item],{from(){throw Error("closed mapping");}});
  expect(()=>view.index_mut(0)).toThrow();
  expect(()=>view.index(-1)).toThrow();
  const s=view.start_snapshot();
  log.push(item,impl_from<string>().RegionConstraintCollector);
  expect(view.region_constraints_in_snapshot(s).next()).toBe(item);
  expect(()=>rollback_to(self,{undo_len:2,_marker:null})).toThrow();
  log.clear();
  expect(log.logs.len()).toBe(0);
  expect(()=>rollback_to(self,s)).toThrow();
  const top=view.start_snapshot();
  log.push(new Tag("PushRegionAssumption",null,null),direct);
  expect(()=>rollback_to(self,top)).toThrow("pushed region assumption but could not pop it");
  expect(log.num_open_snapshots).toBe(1);
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-undo-"));
  try{
    expect(auditProbe(dir,entry).causes).toBe(0);
    const caller=join(import.meta.dir,"infer-snapshot-aot.ts"),native=buildProbe(dir,caller);
    expect(native.causes,native.log).toBe(0);
    for(const cmd of [[process.execPath,caller],[native.probe]]){
      const run=Bun.spawnSync(cmd,{cwd:root});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

async function inputs(dir:string){
  const deps=await passSources(dir);
  await Bun.write(join(deps[0],"src/macros.rs"),`
#[macro_export] macro_rules! debug {
  ($($t:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::DEBUG, $($t)*) };
}`);
  const ena=join(dir,"ena-0.14.4");
  await Bun.write(join(ena,"Cargo.toml"),'[package]\nname="ena"\nversion="0.14.4"\nedition="2021"\n');
  await Bun.write(join(ena,"src/lib.rs"),"pub mod undo_log;pub mod unify;pub mod snapshot_vec;");
  await Bun.write(join(ena,"src/unify/mod.rs"),"mod backing_vec; pub use self::backing_vec::Delegate;");
  await Bun.write(join(ena,"src/unify/backing_vec.rs"),"pub struct Delegate<K>(PhantomData<K>);");
  await Bun.write(join(ena,"src/snapshot_vec.rs"),"pub enum UndoLog<D:SnapshotVecDelegate>{NewElem(usize),SetElem(usize,D::Value),Other(D::Undo),}");
  await Bun.write(join(ena,"src/undo_log.rs"),`
    pub trait Rollback<U>{fn reverse(&mut self,undo:U);}
    pub trait UndoLogs<T>{
        fn in_snapshot(&self)->bool{self.num_open_snapshots()>0}
        fn num_open_snapshots(&self)->usize;
        fn push(&mut self,undo:T);
        fn clear(&mut self);
        fn extend<I>(&mut self,undos:I) where I: IntoIterator<Item=T>;
    }`);
  return [...deps,ena];
}

test("enum and From macro bind repeated arguments to their source and reject a changed Into implementation",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-log-"));
  try{
    const deps=await inputs(dir),{targets}=sourceOptions(["--compiler-targets"]);
    for(const arch of ["arm64","x64"]){
      const d=join(dir,arch),index=moduleIndex(compiler,d,hostCfg(arch),new Map(),"../rust/library",deps,undefined,undefined,undefined,targets);
      const dest=index.target(file),resolver=index.resolver(file,dest,()=>undefined,true);
      const render=(s:string)=>translate(s,dest,resolver);
      expect(render(source)).toBe(code.replace(/^\/\/ Generated by rc2ts\.\n/,""));
      expect(render(source.replaceAll("TypeVariables","Variables"))).toContain('VariablesEqRelation:');
      const scope=resolver.recordIndex!().scope.find(["type_variable","UndoLog"])!.owner;
      const data=scope.source(),tokens=data.tokens.slice(),i=tokens.findIndex((t,j)=>t==="EqRelation"&&tokens[j-1]==="::");
      expect(i).toBeGreaterThan(0);
      tokens[i]="SubRelation";
      expect(()=>intoVariants({...scope,source:()=>({...data,tokens})})).toThrow();
      for(const [from,to] of [
        ["idx) =>","other) =>"],["x.into()","x"],["$ctor:ident","$ctor:ty"],
        ["ty::FloatVid","ty::IntVid"],["finalize_rollback","finalize"],
        ["self.logs.len() >=","self.logs.len() <"],["self.logs.push(undo.into())","self.logs.clear()"],
        ["rustc_data_structures::undo_log","other::undo_log"]
      ]){
        expect(source).toContain(from);
        expect(()=>render(source.replaceAll(from,to)),from).toThrow();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

test("probes collect origins, resolve, undo, then recreate only fresh variables and preserve error values",()=>{
  const phases:string[]=[];
  const stop=onSpanTransition((name,phase)=>phases.push(name+" "+phase));
  try{
    const env=verifyProbes();
    expect(env.lastOrigin).toEqual({span:0n,param_def_id:null});
    expect(phases.slice(0,6)).toEqual(["fudge_inference_if_ok enter","probe enter","rollback_to enter",
      "rollback_to exit","probe exit","fudge_inference_if_ok exit"]);
    expect(phases.slice(-4)).toEqual(["commit_if_ok enter","commit_from enter","commit_from exit","commit_if_ok exit"]);
  }finally{stop();}
  const keys=new IndexKey<number>(30);
  expect(keys.from_index(30)).toBe(30);
  for(const bad of [31,-1,NaN,Infinity,0.5])expect(()=>keys.from_index(bad)).toThrow();
  for(const ty of [InferTy.FreshTy,InferTy.FreshIntTy,InferTy.FreshFloatTy]){
    const env=new Env();
    expect(()=>fudge.fudge_inference_if_ok<string,Batch,string>(env,()=>{
      env.inner.count++;
      return Ok(new Batch([new Variable(ty,1)],new Constant(0),new Life(0)));
    })).toThrow("unexpected fresh infcx var");
    expect(snapshots(env).in_snapshot()).toBe(false);
  }
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-probe-"));
  try{
    for(const name of ["fudge","mod"]){
      const unit=join(output,path,"..",name+".ts");
      const body=read(join(compiler,path,"..",name+".rs"));
      expect(similarity(body,read(unit))).toBeGreaterThanOrEqual(.6);
      for(const line of body.match(/\/\/[^\n]*/g)??[])expect(read(unit)).toContain(line);
      expect(auditProbe(dir,unit).causes).toBe(0);
    }
    const caller=join(import.meta.dir,"infer-snapshot-probe.ts"),native=buildProbe(dir,caller);
    expect(native.causes,native.log).toBe(0);
    for(const cmd of [[process.execPath,caller],[native.probe]]){
      const run=Bun.spawnSync(cmd,{cwd:root});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

test("the combined snapshot uses the converted children, typed fold and the original key bounds",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-rebind-"));
  try{
    const deps=await inputs(dir),{targets}=sourceOptions(["--compiler-targets"]);
    await Bun.write(join(deps.at(-1)!,"src/unify/mod.rs"),
      "pub trait UnifyKey{fn from_index(i:u32)->Self;} mod backing_vec;pub use self::backing_vec::Delegate;");
    for(const arch of ["arm64","x64"]){
      const d=join(dir,arch),index=moduleIndex(compiler,d,hostCfg(arch),new Map(),"../rust/library",deps,undefined,undefined,undefined,targets);
      for(const name of ["fudge","mod"]){
        const src=join(compiler,path,"..",name+".rs"),dest=index.target(src);
        const generated=(rs:string)=>read(rs.replace(compiler,output).replace(/\.rs$/,".ts")).replace(/^\/\/ Generated by rc2ts\.\n/,"");
        const resolver=index.resolver(src,dest,generated,true);
        const render=(s:string)=>translate(s,dest,resolver);
        const body=read(src);
        expect(render(body)).toBe(generated(src));
        const edits=name==="mod"?[
          ["self.universe.set(universe)","self.universe.set(0)"],["r.is_ok()","r.is_err()"],
          ["inner.rollback_to(undo_snapshot)","inner.commit(undo_snapshot)"]
        ]:[
          ["snapshot_var_len as u32","0"],["origin, universe: _","origin, universe"],
          [".type_vars.0.start",".float_vars.0.start"],["?;",";"],["ty.super_fold_with(self)","ty"]
        ];
        for(const [from,to] of edits){
          expect(body).toContain(from);
          expect(()=>render(body.replaceAll(from,to)),from).toThrow();
        }
        if(name==="fudge")expect(render(body.replaceAll("float_vars_since_snapshot","new_float_vars"))).toContain("function new_float_vars");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

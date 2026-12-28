import {test,expect} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";
import {inputs} from "./infer-sources";
import {deriveRegistration} from "./derivation";
import {captureDebug,captureInfo,PredicateObligations} from "../src/snapshot";
import {clone,FxHashMap} from "../src/undo-log";
import {ProjectionCacheKey,ProjectionCacheStorage,ProjectionCacheEntry,Normalized,impl,with_log,type NormalizedTerm} from "../output/rustc_infer/src/traits/project";
import {InferCtxtUndoLogs} from "../output/rustc_infer/src/infer/snapshot/undo_log";
import {EvaluationResult} from "../output/rustc_middle/src/traits/select";
import {verify} from "./project-cache-aot";

const root=join(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
const read=(file:string)=>readFileSync(file,"utf8");
const path="rustc_infer/src/traits/project",file=join(compiler,path+".rs");
const source=read(file),entry=join(output,path+".ts"),code=read(entry);

test("immutable key snapshots compare indices and the identities of both interned lists",()=>{
  const key=ProjectionCacheKey.new<string>;
  const args={rust_type:"GenericArgs" as const,value:"🐧"};
  const bounds={caller_bounds:{rust_type:"Clauses" as const,value:"ctx"}};
  const term={kind:{tag:"ProjectionTy" as const,def_id:{krate:8,index:5}},args,_use_alias_new_instead:undefined};
  const a=key(term,bounds),map=new FxHashMap<ProjectionCacheKey<string>,number>();
  map.insert(a,1);
  expect(clone(a)).toBe(a);
  expect(map.index(key({...term},{...bounds}))).toBe(1);
  expect(map.get(key({...term,args:{...args}},bounds))).toBeNull();
  expect(map.get(key(term,{caller_bounds:{...bounds.caller_bounds}}))).toBeNull();
  expect(map.get(key({...term,kind:{...term.kind,tag:"OpaqueTy"}},bounds))).toBeNull();
  term.kind.def_id.index=6;
  expect(a.term.kind.def_id.index).toBe(5);
  expect(Object.isFrozen(a.term.kind.def_id)).toBe(true);
  expect(map.get(key(term,bounds))).toBeNull();
  for(const bad of [-1,0x100000000,1.5,NaN]){
    term.kind.def_id.index=bad;
    expect(()=>key(term,bounds)).toThrow();
    expect(()=>clone({args})).toThrow();
  }
  if(false){
    // @ts-expect-error caller bounds and argument lists are different interned types
    key(term,{caller_bounds:args});
    // @ts-expect-error keys must carry one of the resolved term variants
    key({...term,kind:{...term.kind,tag:"Unknown"}},bounds);
  }
  const cache=impl(with_log(new ProjectionCacheStorage<string>(),new InferCtxtUndoLogs<string>()));
  expect(()=>cache.ambiguous(a)).toThrow("never started projecting");
  const existing=cache.try_start(a);
  expect(existing.ok?null:existing.error.tag).toBe(ProjectionCacheEntry.Ambiguous.tag);
  cache.clear();
  expect(cache.try_start(a).ok).toBe(true);
  const value:NormalizedTerm<string>={value:{rust_type:"Term",value:"字"},obligations:PredicateObligations.new()};
  value.obligations.push({rust_type:"PredicateObligation",value:"ξ"});
  const next=Normalized.with(value,42);
  expect(next.value).toBe(42);
  expect(next.obligations).toBe(value.obligations);
  for(const result of [EvaluationResult.EvaluatedToAmbig,EvaluationResult.EvaluatedToErr,
    EvaluationResult.EvaluatedToAmbigStackDependent,EvaluationResult.EvaluatedToOkModuloOpaqueTypes,
    EvaluationResult.EvaluatedToOkModuloRegions,EvaluationResult.EvaluatedToOk]){
    cache.insert_term(a,value);
    expect(cache.is_complete(a)).toBeNull();
    cache.complete(a,result);
    expect(cache.is_complete(a)).toBe(result);
    const hit=cache.try_start(a);
    if(hit.ok||hit.error.tag!==ProjectionCacheEntry.NormalizedTerm)throw Error("wrong cache entry");
    expect(hit.error.ty.obligations.is_empty()).toBe(result===EvaluationResult.EvaluatedToOk);
    expect(value.obligations.is_empty()).toBe(false);
  }
});

test("projection, region and opaque changes roll back through the same log after a nested commit",()=>{
  expect(similarity(source,code)).toBeGreaterThanOrEqual(.6);
  for(const line of source.match(/\/\/[^\n]*/g)??[])expect(code).toContain(line);
  const events:{pattern:string;args:unknown[]}[]=[],debug:typeof events=[];
  captureInfo(events);captureDebug(debug);
  try{verify();}finally{captureInfo();captureDebug();}
  expect(events.filter(x=>x.pattern.includes("completing"))).toHaveLength(2);
  expect(events.filter(x=>x.pattern.includes("ignoring"))).toHaveLength(1);
  expect(debug.some(x=>x.pattern==="Not overwriting Recur")).toBe(true);
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-project-"));
  try{
    expect(auditProbe(dir,entry).causes).toBe(0);
    const caller=join(import.meta.dir,"project-cache-aot.ts"),native=buildProbe(dir,caller);
    expect(native.causes,native.log).toBe(0);
    for(const cmd of [[process.execPath,caller],[native.probe]]){
      const run=Bun.spawnSync(cmd,{cwd:root});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

test("both targets retain the map dependency, body effects and evaluation rule",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-cache-"));
  try{
    const deps=await inputs(dir),{targets}=sourceOptions(["--compiler-targets"]);
    await Bun.write(join(deps[0],"src/macros.rs"),`#[macro_export] macro_rules! debug {($($t:tt)*)=>{$crate::event!($crate::Level::DEBUG,$($t)*)};}
      #[macro_export] macro_rules! info {($($t:tt)*)=>{$crate::event!($crate::Level::INFO,$($t)*)};}`);
    const thin=join(dir,"thin-vec");
    await Bun.write(join(thin,"Cargo.toml"),'[package]\nname="thin-vec"\nversion="0.2.21"\nedition="2021"');
    await Bun.write(join(thin,"src/lib.rs"),"pub struct ThinVec<T>(T);");
    const defs=await deriveRegistration(dir);
    for(const arch of ["arm64","x64"]){
      const d=join(dir,arch),index=moduleIndex(compiler,d,hostCfg(arch),defs,"../rust/library",[...deps,thin],undefined,undefined,undefined,targets);
      const dest=index.target(file);
      const generated=(rs:string)=>read(rs.replace(compiler,output).replace(/\.rs$/,".ts")).replace(/^\/\/ Generated by rc2ts\.\n/,"");
      const resolver=index.resolver(file,dest,generated,true);
      const render=(s:string)=>translate(s,dest,resolver);
      expect(render(source)).toBe(generated(file));
      expect(render(source.replaceAll("fn try_start","fn start_new"))).toContain("start_new(key:");
      for(const [from,to] of [
        ["must_apply_considering_regions","may_apply"],["ty.clone()","ty"],
        ["Some(result)","None"],["entry.clone()","entry"],[".reverse(undo)",".clear()"],
        ["SnapshotMapStorage","SnapshotMapRef"],["ProjectionCacheEntry::Recur","ProjectionCacheEntry::Invalid"]
      ]){
        expect(source).toContain(from);
        expect(()=>render(source.replaceAll(from,to)),from).toThrow();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {cacheModels} from "../src/solver-cache";
import {auditProbe,buildProbe} from "./native-audit";
import {bits} from "./type-folder-fixture";
import {HashMap} from "../src/linked";
import {GlobalCache} from "../output/rustc_type_ir/src/search_graph/global_cache";
import {AvailableDepth,CycleHeads} from "../output/rustc_type_ir/src/search_graph/mod.cache";

const root=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const base="rustc_type_ir/src/search_graph",rel=base+"/global_cache";

async function registry(dir:string){
  const libs:string[]=[];
  for(const [name,version,body] of [
    ["bitflags","2.13.2",bits],
    ["rustc-hash","2.1.4",`use std::collections::{HashMap,HashSet};
      pub struct FxBuildHasher;
      pub type FxHashMap<K,V>=HashMap<K,V,FxBuildHasher>;
      pub type FxHashSet<V>=HashSet<V,FxBuildHasher>;`],
    ["derive-where","1.7.0",`#[proc_macro_attribute] pub fn derive_where(args:TokenStream,input:TokenStream)->TokenStream{input}
      #[proc_macro_derive(DeriveWhere,attributes(derive_where))] pub fn expand(input:TokenStream)->TokenStream{input}`]
  ]){
    const dep=join(dir,name+"-"+version);
    await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="'+name+'"\nversion="'+version+'"\nedition="2021"\n'+
      (name==="derive-where"?'[lib]\nproc-macro=true\n':''));
    await Bun.write(join(dep,"src/lib.rs"),body);
    libs.push(dep);
  }
  return libs;
}

test("tracked cache validates active types, the original depth comparison and closure arguments",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-global-"));
  try{
    const index=moduleIndex(root,dir,hostCfg(),new Map(),"../rust/library",await registry(dir));
    const file=join(root,rel+".rs"),source=readFileSync(file,"utf8");
    const dest=index.target(file),resolver=index.resolver(file,dest,()=>undefined,true);
    const run=(s:string)=>translate(s,dest,resolver),ts=run(source);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    expect(run(source.replaceAll("GlobalCache","TrackedStore"))).toContain("class TrackedStore");
    expect(run(source.replaceAll("input","goal"))).toContain("quoted(goal)");
    for(const [from,to] of [
      ["derive_where(Default","derive_where(Debug"],["FxBuildHasher","OtherHasher"],
      ["cache_entry_is_applicable(required_depth)","cache_entry_is_applicable(additional_depth)"],
      ["candidate_is_applicable(nested_goals)","candidate_is_applicable(result)"],
      ["cx.assert_evaluation_is_concurrent();",""],["get(&additional_depth)","get(&required_depth)"],
      ["{input:?}","{result:?}"],["cx.get_tracked(&result)","cx.get_tracked(&input)"]
    ]){
      expect(source).toContain(from);expect(()=>run(source.replace(from,to)),to).toThrow();
    }
    const ctx=resolver.recordIndex!(),owner=ctx.scope.parent!()!;
    const model=cacheModels(ctx,owner);
    expect(similarity(model.rust,model.ts)).toBeGreaterThanOrEqual(.6);
    expect(readFileSync(join(out,base,"mod.cache.ts"),"utf8")).toEndWith(model.ts);
    const original=owner.source();
    const implementations=original.implementations.map(d=>({...d,row:d.row.map((t,i)=>t===">"&&d.row[i+1]==="="?"<":t)}));
    expect(()=>cacheModels(ctx,{...owner,source:()=>({...original,implementations})})).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("only same-depth overflows conflict, concurrent successes must agree and carry the original diagnostic",()=>{
  class Context {
    declare Input:string;
    declare Result:number;
    declare DepNodeIndex:number;
    declare Tracked:number;
    races=0;
    mk_tracked(value:number){return value;}
    get_tracked(value:number){return value;}
    assert_evaluation_is_concurrent(){this.races++;}
  }
  const cx=new Context(),cache=GlobalCache.default<Context>(),heads=new CycleHeads();
  const nested_goals={nested_goals:HashMap.default<string,number>()};
  const put=(required_depth:number,result:number,encountered_overflow:boolean)=>{
    cache.insert(cx,"變數🦀", {nested_goals,heads,encountered_overflow,required_depth,result},1);
  };
  put(2,1,true);put(3,2,true);put(2,1,false);
  expect(cx.races).toBe(0);
  expect(()=>put(2,3,false)).toThrow('"變數🦀"');
  expect(()=>put(2,3,true)).toThrow();
  expect(cx.races).toBe(2);
  expect(()=>new AvailableDepth(-1)).toThrow();
  expect(cache.get(cx,"not cached",new AvailableDepth(9),()=>true)).toBeNull();
});

test("JIT and Native AOT select success, exact overflow, callback rejection and tracked dependencies",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-global-aot-"));
  try{
    for(const name of ["global_cache","global_cache.inputs","mod.cache","mod.solver"]){
      const r=auditProbe(dir,join(out,base,name+".ts"));expect(r.causes,r.log).toBe(0);
    }
    const entry=join(import.meta.dir,"type-folder-global-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const r=Bun.spawnSync(command);
      expect(r.exitCode,r.stderr.toString()).toBe(0);
      expect(r.stdout.toString().trim().split("\n")).toEqual([
        "none -1 false 0 0 0","none -1 false 0 0 0","overflow 3 true 2 0 1","ok🦀 4 false 3 0 2",
        "other 4 true 5 0 4","none -1 false 5 0 5","ok🦀 4 false 9 2 6","true",
      ]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

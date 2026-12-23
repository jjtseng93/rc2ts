import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,relative} from "node:path";
import {moduleIndex} from "../src/modules";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {flowTrait,unitImpl} from "../src/flow-traits";
import {visitorLoop} from "../src/filter-visitors";
import {buildProbe} from "./native-audit";

const root=join(import.meta.dir,"../compiler");
const read=(file:string)=>readFileSync(file,"utf8");
const files=["remove_place_mention","remove_storage_markers"].map(s=>join(root,"rustc_mir_transform/src",s+".rs"));

// Resolve a real macro_export through a tiny local crate. The production
// audit uses the pinned registry sources. Unit tests don't access a cache.
async function fixture(dir:string,level="TRACE"){
  const dep=join(dir,"tracing-0.1.0"),hash=join(dir,"hash");
  await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="tracing"\nversion="0.1.0"\nedition="2021"\n');
  await Bun.write(join(dep,"src/lib.rs"),'mod macros;');
  await Bun.write(join(dep,"src/macros.rs"),`
#[macro_export]
macro_rules! trace {
  ($k:ident = %$v:ident, $($t:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::${level}, { $k = %$v, $($t)* }) };
  ($($t:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::${level}, $($t)*) };
}`);
  await Bun.write(join(hash,"Cargo.toml"),'[package]\nname="rustc-hash"\nversion="2.1.4"\nedition="2021"\n');
  await Bun.write(join(hash,"src/lib.rs"),"pub type FxHashMap<K,V> = std::collections::HashMap<K,V,FxBuildHasher>; pub struct FxBuildHasher;");
  const out=join(dir,"out"),index=moduleIndex(root,out,undefined,undefined,undefined,[dep,hash]);
  function caller(file:string){
    const entry=index.target(file),resolver=index.resolver(file,entry,()=>undefined,true);
    const ctx=resolver.recordIndex!(),impl=unitImpl(ctx.scope,ctx.scope.source().implementations[0]);
    const run=(rs=read(file))=>translate(rs,entry,resolver);
    return {entry,ctx,impl,run};
  }
  return {out,index,caller};
}

test("shared visitor projections are independent of the first consumer",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-visitor-"));
  try{
    for(const order of [files,files.slice().reverse()]){
      const {out,index,caller}=await fixture(join(dir,order[0]===files[0]?"a":"b"));
      const outputs=new Map<string,string>();
      for(const file of order){
        const {run,ctx,impl,entry}=caller(file);
        const model=flowTrait(ctx,impl,visitorLoop);
        for(const p of model.portions)expect(similarity(p.source,p.ts),p.scope.id).toBeGreaterThanOrEqual(.6);
        const ts=run();
        expect(similarity(read(file),ts)).toBeGreaterThanOrEqual(.6);
        expect(ts).toContain("import * as mir");
        expect(ts).toContain("data.retain_statements(statement => match(statement.kind,");
        expect(read(join(import.meta.dir,"../output",relative(out,entry)))).toEndWith(ts);
        outputs.set(file,ts);
      }
      await index.writePaths(outputs);
      for(const name of ["index.ts","@pass_manager.d.ts"]){
        const relativeName=join("rustc_mir_transform/src",name);
        expect(read(join(out,relativeName))).toEqual(read(join(import.meta.dir,"../output",relativeName)));
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

test("visitor names and fields come from Rust and an invalid pattern or macro stops translation",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-visitor-"));
  try{
    const {caller}=await fixture(dir);
    const {run}=caller(files[0]),rs=read(files[0]);
    const renamed=run(rs.replaceAll("RemovePlaceMention","StripTemporary").replace(/\bstatement\b/g,"row")
      .replace("PlaceMention(..)","StorageLive(..)").replace("Running","🦀"));
    expect(renamed).toContain('readonly type_name = "StripTemporary"');
    expect(renamed).toContain('trace("🦀 StripTemporary on {:?}")?.(body.source)');
    expect(renamed).toContain("match(row.kind,");
    expect(renamed).toContain("mir.StatementKind.StorageLive");
    for(const [from,to] of [
      ["mir_preserve_ub","mir_enable_passes"],["mir_preserve_ub","nonexistent"],
      ["&mut Body","&Body"],["body.source","body.nonexistent"],["StatementKind::Nop","StatementKind::Nop(..)"],
      ["PlaceMention(..)","PlaceMention"],["PlaceMention(..)","StorageLive(x)"],
      ["StatementKind::PlaceMention(..)","StatementKind::Nop"],["=> false","=> false || true"],
      ["_ => true","_ if flag => true"],["=> true","=> 1"],["ctx: &crate::PassCtx","ctx: crate::PassCtx"],
      ["body.basic_blocks","body.blocks"],["data.retain_statements","data.drop_statements"],
      ["body.source);","body.source); trace!(\"extra\");"],
    ]){
      expect(rs).toContain(from);
      expect(()=>run(rs.replace(from,to)),to).toThrow();
    }
    const storage=caller(files[1]);
    expect(()=>storage.run(read(files[1]).replace("emit_lifetime_markers","nonexistent"))).toThrow();
    const rebound=await fixture(join(dir,"wrong"),"WARN");
    expect(()=>rebound.caller(files[0]).run()).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

test("MIR visitor policy, overrides, tracing, statement retention and CFG identity in JIT and native code",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-passes-"));
  try{
    const entry=join(import.meta.dir,"records-passes-aot.ts"),{probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    const expected=["RemovePlaceMention mir_pass_remove_place_mention RemoveStorageMarkers mir_pass_remove_storage_markers true"];
    for(const attrs of [false,true])for(let n=0;n<=3;n++)for(const bound of [undefined,1,2,2]){
      const level=attrs&&bound!==undefined?Math.min(n,bound):n;
      expected.push([level,attrs&&bound===undefined?2:1,+attrs,level>0,Number(level>0)].join(" "));
    }
    expected.push("true true","false false","{} as requested by flag RemovePlaceMention Running",
      "{} as requested by flag RemoveStorageMarkers Not running","true false","Running RemovePlaceMention on {:?} - source",
      "ConstEvalCounter:012","StorageLive:34","StorageDead:5","end:67","Running RemoveStorageMarkers on {:?} - source",
      "ConstEvalCounter:012","end:34567","true");
    for(const cmd of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(cmd,{cwd:dir});
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString()).toBe(expected.join("\n")+"\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("the unit policy skips both the flag override and its lookup",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-required-"));
  try{
    const {out,index,caller}=await fixture(dir);
    const file=files[1],{entry,run}=caller(file);
    const rust=read(file).replace(/PassPolicy::optional\(.*\)/,"PassPolicy::Required");
    expect(()=>run(rust.replace("::Required","::Missing"))).toThrow();
    expect(()=>run(rust.replace("::Required","::Required()"))).toThrow();
    const ts=run(rust);
    expect(similarity(rust,ts)).toBeGreaterThanOrEqual(.6);
    expect(ts).toContain("return PassPolicy.Required;");
    await Bun.write(entry,ts);
    await index.writePaths(new Map([[file,ts]]));
    const script=join(out,"probe.ts");
    await Bun.write(script,`import {PassCtx,PassPolicy,specialize} from "./rustc_mir_transform/src";
import {RemoveStorageMarkers} from "./rustc_mir_transform/src/remove_storage_markers";
import type {TyCtxt} from "./rustc_mir_transform/src/@pass_manager";
import type {DefId} from "./rustc_span/src/def_id.types";
const tcx={
  sess:{mir_opt_level(){return 0;},get opts(){throw Error("queried flags for a mandatory pass");}},
  def_kind(){return {has_codegen_attrs(){return false;}};}
} as unknown as TyCtxt<unknown>;
const ctx=PassCtx.for_body(tcx,{} as DefId),pass=new RemoveStorageMarkers<unknown>();
const run=specialize(RemoveStorageMarkers);
console.log(pass.policy(ctx)===PassPolicy.Required,run(pass,ctx));
`);
    const {probe,causes,log}=buildProbe(dir,script,join(out,"tsconfig.json"));
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,script],[probe]]){
      const result=Bun.spawnSync(cmd);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString()).toBe("true true\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

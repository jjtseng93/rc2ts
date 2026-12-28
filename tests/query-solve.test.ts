import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {solveQuery} from "../src/query-solve";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {auditProbe,buildProbe} from "./native-audit";
import {Variance as V,xform} from "../output/rustc_type_ir/src/lib.xform";
import {vec,match_pairs,_} from "../src/host-solutions";
import {DefIdMap,LocalDefIdMap} from "../src/collections";

const root=join(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
const query="rustc_hir_analysis/src/variance/solve",projection="rustc_type_ir/src/lib.xform";
const terms="rustc_hir_analysis/src/variance/terms";

test("all pair transforms, bounds, default capture and local map conversion",()=>{
  const keys=[V.Covariant,V.Contravariant,V.Invariant,V.Bivariant];
  for(const ambient of keys)for(const nested of keys){
    const opposite=nested===V.Contravariant?V.Covariant:nested===V.Covariant?V.Contravariant:nested;
    expect(xform(ambient,nested)).toBe(ambient===V.Covariant?nested:ambient===V.Contravariant?opposite:ambient);
  }
  expect(match_pairs<number>(1,2,[1,_,8],[_,2,9])).toBe(8);
  expect(()=>match_pairs<number>(1,2,[2,_,8])).toThrow();
  const values=vec<number>(255,2);
  expect(values.slice(0,2)).toEqual([255,255]);
  for(const i of [-1,2,2.5,NaN]){
    expect(()=>values.index(i)).toThrow();
    expect(()=>values.set(i,1)).toThrow();
  }
  expect(()=>values.set(0,256)).toThrow();
  expect(()=>vec(-1,3)).toThrow();
  expect(()=>values.slice(1,0)).toThrow();
  expect(()=>values.slice(0,3)).toThrow();
  const map=new LocalDefIdMap<number>();
  const key={local_def_index:4};
  expect(()=>map.index(key)).toThrow();
  map.insert(key,0);
  expect(map.index({...key})).toBe(0);
  expect(map.insert({...key},8)).toBe(0);
  const result=DefIdMap.from(map.items().map((key,mapped)=>({id:{krate:1,index:key.local_def_index},mapped})));
  expect(result.get({krate:1,index:4})).toBe(8);
  expect(result.get({krate:2,index:4})).toBeNull();
});

test("term construction, fixed-point solving, overrides, inherited const and unused function slots in JIT and AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-solve-"));
  try{
    const entry=join(output,query+".ts");
    expect(similarity(readFileSync(join(compiler,query+".rs"),"utf8"),readFileSync(entry,"utf8"))).toBeGreaterThanOrEqual(.6);
    for(const f of [entry,join(output,projection+".ts")])expect(auditProbe(dir,f).causes).toBe(0);
    const caller=join(import.meta.dir,"query-solve-aot.ts"),native=buildProbe(dir,caller);
    expect(native.causes,native.log).toBe(0);
    for(const cmd of [[process.execPath,caller],[native.probe]]){
      const run=Bun.spawnSync(cmd,{cwd:root});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("solver follows its original modules and rejects mismatched providers, arms and updates",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-solver-"));
  try{
    const dep=join(dir,"tracing-0.1.0");
    await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="tracing"\nversion="0.1.0"\nedition="2021"\n');
    await Bun.write(join(dep,"src/lib.rs"),"mod macros;");
    await Bun.write(join(dep,"src/macros.rs"),`
#[macro_export] macro_rules! debug {
  ($($t:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::DEBUG, $($t)*) };
}`);
    const hash=join(dir,"rustc-hash-2.1.4");
    await Bun.write(join(hash,"Cargo.toml"),'[package]\nname="rustc-hash"\nversion="2.1.4"\nedition="2024"\n');
    await Bun.write(join(hash,"src/lib.rs"),"pub type FxHashSet<V> = HashSet<V,FxBuildHasher>;");
    const {targets}=sourceOptions(["--compiler-targets"]);
    const file=join(compiler,query+".rs"),source=readFileSync(file,"utf8");
    const provider=readFileSync(join(output,terms+".ts"),"utf8");
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch);
      const index=moduleIndex(compiler,out,hostCfg(arch),undefined,"../rust/library",[dep,hash],undefined,undefined,undefined,targets);
      const render=(rs:string,ts=provider)=>{
        const r=index.resolver(file,index.target(file),p=>p===join(compiler,terms+".rs")?ts:undefined,true);
        const code=solveQuery(rustTokens(rs,true),r.recordIndex);
        if(!code)throw SyntaxError("unsupported");
        return code;
      };
      const baseline=render(source);
      expect(similarity(source,baseline)).toBeGreaterThanOrEqual(.6);
      expect(render(source.replaceAll("glb","meet").replaceAll("changed","progress")))
        .toContain("let new_value = meet(variance, old_value)");
      expect(()=>render(source,provider.replace("TermsContext","Other"))).toThrow();
      for(const [from,to] of [["ty::Invariant","ty::NoSuchCase"],["(x, ty::Bivariant)","(x, ty::Covariant)"],
        ["ty::FnDef","ty::Bool"],["ty::GenericParamDefKind::Const","ty::GenericParamDefKind::Lifetime"],
        ["v1.xform(v2)","v1.xform(v1)"],["(ty::Bivariant, x) => x","(ty::Bivariant, x) => y"],
        ["solutions[start + i]","solutions[start - i]"],[".retain(",".filter("],
        ["tracing::debug","shadow::debug"],[".skip_norm_wip()",""]]){
        expect(source).toContain(from);
        expect(()=>render(source.replace(from,to))).toThrow();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

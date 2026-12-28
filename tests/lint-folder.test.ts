import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {sliceIter} from "../src/compat";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";

const compiler=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_lint/src/gpukernel_abi";

test("folding pass preserves type patterns and verifies the ABI, attribute arms and context",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-folder-"));
  try{
    const index=moduleIndex(compiler,dir,hostCfg());
    const file=join(compiler,rel+".rs"),dest=index.target(file),source=readFileSync(file,"utf8");
    const resolver=index.resolver(file,dest,()=>undefined,true);
    const run=(s:string)=>translate(s,dest,resolver);
    const ts=run(source);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    const changed=run(source.replaceAll("has_invalid","invalid").replace("ExternAbi::GpuKernel","ExternAbi::Rust")
      .replace("ty::Float(_)","ty::Infer(_)"));
    expect(changed).toContain("this.invalid = true");
    expect(changed).toContain("abi !== ExternAbi.Rust");
    expect(changed).toContain("ty.Uint, ty.Infer");
    for(const [from,to] of [
      ["ty::Bool","ty::Unknown"],["ty::Int(_)","ty::Int(_, _)"],["ty::RawPtr(_, _)","ty::Slice(_)"],
      ["ty::Alias(_, _)","ty::Alias(_)"],["ty::Placeholder(_)","ty::Placeholder(_, _)"],
      ["ty.super_fold_with","ty.fold_with"],["ExternAbi::GpuKernel","ExternAbi::System"],
      ["skip_norm_wip()","skip_unknown()"],["iter::zip","iter::chain"],
      ["ExportName { .. }","ExportName(..)"],["NoMangle(..)","NoMangle { .. }"],
      ["input_hir.hir_id","input_hir.span"],["!ty.pointee_metadata_ty_or_projection","ty.pointee_metadata_ty_or_projection"],
      ["cx.tcx.instantiate_bound_regions_with_erased","cx.tcx.erase_regions"]
    ]){
      expect(source).toContain(from);expect(()=>run(source.replace(from,to)),to).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("JIT and native AOT fold all paired input types and respect both export attributes",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-folder-test-"));
  try{
    for(const file of [rel,rel+".imports"]){
      const audit=auditProbe(dir,join(out,file+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"lint-folder-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    const args=["IMPROPER_GPU_KERNEL_ARG 3 13 false","IMPROPER_GPU_KERNEL_ARG 4 14 true","super true"];
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual([
        ...args,"MISSING_GPU_KERNEL_EXPORT_NAME 1 true",...args,...args
      ]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("zip of borrowed slices preserves identity and truncates to the shorter side",()=>{
  const value={a:1};
  const pairs=sliceIter.zip([value],[0,1]);
  expect(pairs).toHaveLength(1);
  expect(pairs[0][0]).toBe(value);
  expect(sliceIter.zip([value],[])).toEqual([]);
});

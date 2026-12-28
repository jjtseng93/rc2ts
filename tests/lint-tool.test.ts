import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";

const compiler=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_lint/src/disallowed_pass_by_ref";

test("tool lint follows declared names, options, attribute checks and path helpers",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-tool-"));
  try{
    const index=moduleIndex(compiler,dir,hostCfg());
    const file=join(compiler,rel+".rs"),dest=index.target(file),source=readFileSync(file,"utf8");
    const resolver=index.resolver(file,dest,()=>undefined,true);
    const run=(s:string)=>translate(s,dest,resolver);
    const ts=run(source);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    const changed=run(source.replaceAll("path_for_pass_by_value","find_marked").replace("rustc::DISALLOWED","plugin::DISALLOWED")
      .replace("external_macro = true","external_macro = false").replace('join(", ")','join("·")'));
    expect(changed).toContain("find_marked(cx, inner_ty)");
    expect(changed).toContain('"plugin::DISALLOWED_PASS_BY_REF"');
    expect(changed).toContain('join("·")');
    expect(changed).not.toContain("report_in_external_macro: true");
    for(const [from,to] of [
      ["hir::Mutability::Not","hir::Mutability::Mut"],["GenericArg::Const","GenericArg::Type"],
      ["LintPassByValue","Unknown"],["trait_impl_of_assoc","impl_of_assoc"],
      ["is_trait_impl: false","is_trait_impl: true"],["adt.did()","did"],["ty.span,","ty.hir_id,"],
      ["suggestion: ty.span","suggestion: ty.inner_ty"],["segments.last","segments.first"],
      ["skip_norm_wip","skip_normalization"],["span_to_snippet","unknown"],["{}{}","{0}{0}"],
      ["@report_in_external_macro","@bogus_flag"]
    ]){
      expect(source).toContain(from);expect(()=>run(source.replace(from,to)),to).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("JIT and native AOT distinguish immutable, generic, alias and ignored paths",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-tool-test-"));
  try{
    for(const file of [rel,rel+".imports"]){
      const audit=auditProbe(dir,join(out,file+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"lint-tool-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual([
        "DisallowedPassByRef 1 rustc::DISALLOWED_PASS_BY_REF true true",
        "true true 範例<'a, 甲🦀, _, _>","true true 範例","true true Self<🦀>"
      ]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

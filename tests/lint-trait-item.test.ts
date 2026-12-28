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
const rel="rustc_lint/src/async_fn_in_trait",helper="rustc_trait_selection/src/error_reporting/traits/suggestions";
const suggest="suggest_desugaring_async_fn_to_impl_future_in_trait";

test("trait lint follows its imported desugaring helper and rejects changed patterns",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-trait-item-"));
  try{
    const index=moduleIndex(compiler,dir,hostCfg());
    const file=join(compiler,rel+".rs"),dest=index.target(file),source=readFileSync(file,"utf8");
    const resolver=index.resolver(file,dest,()=>undefined,true);
    const run=(s:string)=>translate(s,dest,resolver);
    const ts=run(source);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    const original=readFileSync(join(compiler,helper+".rs"),"utf8");
    const start=original.indexOf("pub fn "+suggest);
    expect(start).toBeGreaterThan(0);
    const rust=original.slice(start,original.indexOf("\n}",start)+2);
    expect(similarity(rust,readFileSync(join(out,helper+".desugar.ts"),"utf8"))).toBeGreaterThanOrEqual(.6);
    const suggestion=readFileSync(join(out,helper+".desugar.ts"),"utf8");
    for(const note of rust.match(/\/\/[^\n]*/g)??[])expect(suggestion).toContain(note);
    const changed=run(source.replaceAll("opaq_def","opaque").replaceAll(" + Send"," + Sync"));
    expect(changed).toContain("opaque.def_id");
    expect(changed).toContain('" + Sync"');
    for(const [from,to] of [
      ["TraitItemKind::Fn","TraitItemKind::Const"],["IsAsync::Async","IsAsync::Never"],
      ["return_type_notation()","unknown_flag()"],["!cx.tcx","cx.tcx"],
      ["is_reachable(","is_private("],["opaq_def.def_id","item.owner_id.def_id"],
      ["emit_node_span_lint","emit_any_lint"],["AsyncFnInTraitDiag { sugg }","AsyncFnInTraitDiag { body }"],
      ["OpaqueDef(","TraitObject("],[suggest+"(","other("]
    ]){
      expect(source).toContain(from);expect(()=>run(source.replace(from,to)),to).toThrow();
    }
    const owner=resolver.recordIndex!().scope.find([suggest])!.owner;
    const row=owner.source().items.get(suggest)!.row;
    for(const [before,after] of [["span_extend_while_whitespace","span_extend"],["last","first"],
      ["constraints","others"],["ty","constant"],["with_hi","with_lo"],["extend","push"]]){
      const i=row.indexOf(before);expect(i).toBeGreaterThan(0);
      try{row[i]=after;expect(()=>run(source),before).toThrow();}
      finally{row[i]=before;}
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("JIT and native AOT emit both multipart suggestions and respect visibility and feature gates",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-trait-test-"));
  try{
    for(const file of [rel,rel+".imports",helper+".desugar"]){
      const audit=auditProbe(dir,join(out,file+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"lint-trait-item-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual([
        "AsyncFnInTrait true","true 15 1 6",'22 22 "impl std::future::Future<Output = "',
        '24 24 "> + Send"','1 7 ""','26 26 "async {"','36 36 "} "',
        "true 15 1 6",'1 7 ""','18 18 " -> impl std::future::Future<Output = ()> + Send"',
        '20 20 " async {} "',"true 15 1 6","none"
      ]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {Option} from "../src/std-checked";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";

const compiler=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_lint/src/autorefs";

test("adjustment lint verifies raw-pointer guards, helpers and exhaustive borrowing rules",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-adjustment-"));
  try{
    const index=moduleIndex(compiler,dir,hostCfg());
    const file=join(compiler,rel+".rs"),dest=index.target(file),source=readFileSync(file,"utf8");
    const resolver=index.resolver(file,dest,()=>undefined,true);
    const run=(s:string)=>translate(s,dest,resolver);
    const ts=run(source);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    const changed=run(source.replaceAll("peel_place_mappers","base_expr").replaceAll("through_overloaded_deref","via_deref"));
    expect(changed).toContain("base_expr(inner)");
    expect(changed).toContain("origin: via_deref ?");
    for(const [from,to] of [
      ["BorrowKind::Raw","BorrowKind::Ref"],["UnOp::Deref","UnOp::Not"],["is_raw_ptr()","is_box()"],
      ["type_dependent_def_id(","type_dependent_def("],["LintNoImplicitAutorefs","UnknownAttr"],
      ["method_did.map","other.map"],["unwrap_or(true)","unwrap_or(false)"],
      ["source_callsite()","shrink_to_hi()"],["raw_ptr_span: dereferenced.span","raw_ptr_span: inner.span"],
      ["@ ..]","@ [_]]"],["!end.is_empty()","end.is_empty()"],["= &base,","= &expr,"],
      ["mutbl.into()","mutbl"],["AutoBorrow::Pin(..)","AutoBorrow::Ref(..)"],
      ["DerefAdjustKind::Builtin | DerefAdjustKind::Pin","DerefAdjustKind::Builtin"]
    ]){
      expect(source).toContain(from);expect(()=>run(source.replace(from,to)),to).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("JIT and native AOT distinguish borrowed adjustments, overloaded derefs and method attributes",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-adjustment-test-"));
  try{
    for(const file of [rel,rel+".imports"]){
      const audit=auditProbe(dir,join(out,file+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"lint-adjustment-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual([
        'DANGEROUS_IMPLICIT_AUTOREFS true true 0 更新🦀 "&mut "',
        'DANGEROUS_IMPLICIT_AUTOREFS true true 0 - "&mut *"',
        'DANGEROUS_IMPLICIT_AUTOREFS true true 1 - "&"',
        'DANGEROUS_IMPLICIT_AUTOREFS true true 1 - "&"',"2"
      ]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("map_or distinguishes None and falsy Some payloads",()=>{
  expect(Option(0).map_or(true,n=>n>0)).toBe(false);
  expect(Option(false).map_or("none",n=>String(n))).toBe("false");
  expect(Option<number>(null).map_or("none",()=>{throw Error("unexpected map");})).toBe("none");
});

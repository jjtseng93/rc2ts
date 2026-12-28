import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {instanceResolution} from "../src/instance-resolution";
import {markedValues} from "../src/type-visitation";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";

const compiler=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_lint/src/noop_method_call",instance="rustc_middle/src/ty/instance.resolve",
  visitor="rustc_type_ir/src/visit.visitor",unit="rustc_ast_ir/src/visit.unit",
  marker="rustc_type_ir/src/unnormalized.constructors";

test("late method resolution follows the loaded type visitor and marker constructors",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-method-"));
  try{
    const index=moduleIndex(compiler,dir,hostCfg());
    const file=join(compiler,rel+".rs"),dest=index.target(file),source=readFileSync(file,"utf8");
    const resolver=index.resolver(file,dest,()=>undefined,true);
    const run=(s:string)=>translate(s,dest,resolver);
    const ts=run(source);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    expect(run(source.replaceAll("arg_adjustments","steps"))).toContain("if (steps.some(");
    for(const [from,to] of [
      ["sym::noop_method_clone","sym::some_unknown_method_name"],["trait_of_assoc","parent"],
      ["new_wip","skip_normalization"],["type_dependent_def","type_dependent_def_id"],
      ["receiver_ty == expr_ty","receiver_ty != expr_ty"],["peel_refs","peel_all"],
      ["Overloaded(_)","Builtin"],[".any(",".all("],["def.did().is_local()","def.did().is_public()"],
      ["expr_ty_adjusted(expr)","expr_ty(expr)"],["shrink_to_lo","shrink_to_hi"]
    ]){
      expect(source).toContain(from);expect(()=>run(source.replace(from,to)),to).toThrow();
    }
    const ctx=resolver.recordIndex!(),owner=ctx.scope.find(["ty","Instance"])!.owner;
    const r=instanceResolution(ctx,owner);
    const sty=ctx.scope.find(["Unnormalized"])!.owner;
    const m=markedValues(sty.find(["ir","Unnormalized"])!.owner,"new_wip");
    for(const [name,data] of [[instance,r],[visitor,r.visitor],[unit,r.visitor.unit],[marker,m]] as const){
      const emitted=readFileSync(join(out,name+".ts"),"utf8");
      expect(emitted).toEndWith(data.ts);
      expect(similarity(data.rust,emitted),name).toBeGreaterThanOrEqual(.6);
    }
    const src=owner.source();
    for(const bad of ["resolve_instance_raw","def_kind","erase_and_anonymize_regions","value_within_limit","type_length"]){
      const implementations=src.implementations.map(d=>({...d,row:d.row.map(k=>k===bad?"unknown_query":k)}));
      expect(()=>instanceResolution(ctx,{...owner,source:()=>({...src,implementations})}),bad).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("JIT and native AOT respect the type length cache, inclusive limit and diagnostic variants",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-resolution-"));
  try{
    for(const p of [rel,rel+".imports",instance,instance+".inputs",visitor,"rustc_type_ir/src/visit.inputs",unit,marker]){
      const audit=auditProbe(dir,join(out,p+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"lint-noop-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual([
        "NOOP_METHOD_CALL 5 克隆🦀 Clone 777","21 1 18","21 1 36","NOOP_METHOD_CALL 5 克隆🦀 Clone -",
        "SUSPICIOUS_DOUBLE_REF_OP SuspiciousDoubleRefCloneDiag true",
        "SUSPICIOUS_DOUBLE_REF_OP SuspiciousDoubleRefDerefDiag true","7 36","1 39 undefined 2 3"
      ]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

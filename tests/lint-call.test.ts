import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {Vec} from "../src/compat";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";

const compiler=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_lint/src/interior_mutable_consts";

test("call lint preserves short-circuit queries, or-patterns, names and diagnostics",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-call-"));
  try{
    const index=moduleIndex(compiler,dir,hostCfg());
    const file=join(compiler,rel+".rs"),dest=index.target(file),source=readFileSync(file,"utf8");
    const resolver=index.resolver(file,dest,()=>undefined,true);
    const run=(s:string)=>translate(s,dest,resolver);
    const ts=run(source);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    const changed=run(source.replaceAll("method_did","callee_id").replace("DefKind::AssocConst","DefKind::Fn"));
    expect(changed).toContain("find_attr(cx.tcx, callee_id");
    expect(changed).toContain("DefKind.Const, DefKind.Fn");
    for(const [from,to] of [
      ["ExprKind::AddrOf","ExprKind::Deref"],["MethodCall(_, receiver","MethodCall(receiver, _"],
      ["LintShouldNotBeCalledOnConstItems","Unknown"],["node_type_opt","node_type"],
      ["DefKind::Const","DefKind::Static"],["if !vis_span","if vis_span"],
      ["suggestions()","formatting()"],["!cx","cx"],["opt_def_id","def_id"],
      ["find_ancestor_inside","find_span"],["Adjust::Deref","Adjust::Borrow"],
      ["receiver_span: receiver.span","receiver_span: expr.span"]
    ]){
      expect(source).toContain(from);expect(()=>run(source.replace(from,to)),to).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("JIT and native AOT check both call forms, spans and lazy attribute reads",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-call-test-"));
  try{
    for(const file of [rel,rel+".imports"]){
      const audit=auditProbe(dir,join(out,file+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"lint-call-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual([
        "true true true 0 static 🦀","true true true 0 static🦀",
        "true true true 0 help","true true true 0 none","5"
      ]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("slice iterators advance through the first match and resume from the next element",()=>{
  const slice=Vec.as_slice([1,0,2]);
  const iter=slice.into_iter();
  expect(iter.any(n=>n===0)).toBe(true);
  expect(iter.any(n=>n===1)).toBe(false);
  expect(iter.any(()=>true)).toBe(false);
  expect(slice.into_iter().any(n=>n===1)).toBe(true);
  expect(slice.last().unwrap()).toBe(2);
  expect(()=>Vec.as_slice<number>([]).last().unwrap()).toThrow();
  expect(()=>Vec.as_slice(new Array<number>(1)).into_iter().any(()=>true)).toThrow();
});

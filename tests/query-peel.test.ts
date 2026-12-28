import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {peel_casts,std_or_core} from "../output/rustc_lint/src/utils";
import {NoCore,NoStd,type Expr} from "../output/rustc_lint/src/utils.imports";
import {auditProbe,buildProbe} from "./native-audit";

const compiler=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output"),rel="rustc_lint/src/utils";

test("late queries verify definition lookups, expression patterns, macro arms and argument counts",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-query-"));
  try{
    const index=moduleIndex(compiler,dir,hostCfg());
    const file=join(compiler,rel+".rs"),dest=index.target(file);
    const source=readFileSync(file,"utf8"),r=index.resolver(file,dest,()=>undefined,true);
    const run=(s:string)=>translate(s,dest,r);
    const ts=run(source);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    expect(run(source.replaceAll("peel_casts","unwrap_cast").replace('Some("core")','Some("🦀")')))
      .toContain("function unwrap_cast");
    expect(run(source.replace('Some("core")','Some("🦀")'))).toContain('Some("🦀")');
    for(const [from,to] of [
      ["sym::ptr_cast ","sym::unknown_symbol999 "],["MethodCall(_, expr, [], _)","MethodCall(_, expr, [_], _)"],
      ["e.hir_id)","e.span)"],["e.peel_blocks()","e.other()"],["def_id),","e),"],
      ["Call(path, [arg])","Call(path, [arg, _])"],["NoCore","UnknownAttribute999"],["crate, NoStd","e, NoStd"],
      ["init.hir_id !=","init.hir_id =="],["let init","let sym"],["rustc_span::sym","other::sym"],
    ]){
      expect(source).toContain(from);
      expect(()=>run(source.replace(from,to)),to).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("peeled HIR IDs compare structurally and ignored attributes never affect crate selection",()=>{
  const kind={Cast:null,Call:null,MethodCall:null,Path:null};
  const e:Expr<unknown>={kind,hir_id:{owner:1,local_id:2},peel_blocks(){return this;}};
  let count=0;
  const unused=():never=>{throw Error("unexpected query");};
  const cx={tcx:{get_diagnostic_name:unused},qpath_res:unused,typeck_results:unused,
    expr_or_init(){if(++count!==1)throw Error("repeated init");return {...e,hir_id:{owner:1,local_id:2}};}};
  expect(peel_casts(cx,e)).toBe(e);
  expect(std_or_core({tcx:{hir_krate_attrs:()=>[{tag:1},{tag:2},{tag:0,v0:{tag:NoCore}}]}})).toBe("std");
  expect(std_or_core({tcx:{hir_krate_attrs:()=>[{tag:0,v0:NoStd},{tag:0,v0:NoCore}]}})).toBeNull();
});

test("nested HIR casts and crate queries run under JIT and native AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-query-"));
  try{
    for(const suffix of [".ts",".imports.ts"]){
      const audit=auditProbe(dir,join(out,rel+suffix));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"query-peel-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual(["1 std core null","3","4","4"]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

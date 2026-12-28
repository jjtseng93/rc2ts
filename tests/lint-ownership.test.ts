import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {threadFlags} from "../src/thread-flags";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";

const compiler=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_lint/src/drop_forget_useless",flags="rustc_middle/src/ty/print/pretty.thread_flags";

test("ownership guards preserve dispatch order and the translated crate query",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-ownership-"));
  try{
    const index=moduleIndex(compiler,dir,hostCfg());
    const file=join(compiler,rel+".rs"),dest=index.target(file),source=readFileSync(file,"utf8");
    const helper=join(compiler,"rustc_lint/src/utils.rs");
    const dep=readFileSync(join(out,"rustc_lint/src/utils.ts"),"utf8");
    for(const unavailable of [undefined,dep.replace("function std_or_core","function other")]){
      const r=index.resolver(file,dest,()=>unavailable,true);
      expect(()=>translate(source,dest,r)).toThrow();
    }
    const resolver=index.resolver(file,dest,path=>path===helper?dep:undefined,true);
    const run=(s:string)=>translate(s,dest,resolver);
    const ts=run(source);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    const changed=run(source.replaceAll("is_single_call_in_arm","only_call")
      .replaceAll("fn_name","function_name").replace("is_copy && !drop_only_call","is_copy"));
    expect(changed).toContain("let drop_only_call = only_call(cx, arg, expr);");
    expect(changed).toContain("matches(function_name, sym.mem_drop) && is_copy)");
    const owner=resolver.recordIndex!().scope.find(["with_no_trimmed_paths"])!.owner;
    const projected=threadFlags(owner,"with_no_trimmed_paths","@rc2ts/compat");
    const emitted=readFileSync(join(out,flags+".ts"),"utf8");
    expect(emitted).toEndWith(projected.ts);
    expect(similarity(projected.rust,emitted)).toBeGreaterThanOrEqual(.6);
    expect(projected.rust).not.toContain("RTN_MODE");
    expect(projected.rust).toContain("NO_TRIMMED_PATH");
    for(const [from,to] of [["replace","set"],["drop","clear"],["get","read"],["Cell","Other"]]){
      const src=owner.source(),tokens=src.tokens.slice();
      tokens[tokens.indexOf(from)]=to;
      expect(()=>threadFlags({...owner,source:()=>({...src,tokens})},"with_no_trimmed_paths","@rc2ts/compat")).toThrow();
    }
    for(const [from,to] of [
      ["sym::mem_forget","sym::unknown_function_123"],["arg_ty.is_ref()","arg_ty.is_raw_ptr()"],
      ["RawPtr(inner_ty, _mutbl)","RawPtr(inner_ty, mutbl)"],["fn_did, arg","fn_did, other"],
      ["fn_path(cx, fn_did)","fn_path(cx, arg)"],[".is_manually_drop()",".is_field()"],
      ["hir_parent_iter(expr.hir_id).nth(0)","hir_parent_iter(expr.hir_id).nth(1)"],
      ["Node::Arm","Node::Stmt"],["StmtKind::Semi","StmtKind::Expr"],["can_have_side_effects()","is_mutable()"],
      ["def_path_str(fn_did)","def_path_str(cx)"],["with_no_trimmed_paths!","with_crate_prefix!"],
      ["let_underscore_ignore_sugg()","other()"],[".until(arg_span)",".until(expr.span)"],
      ["from_fn: fn_name","from_fn: arg"],["std_or_core(cx)","other(cx)"]
    ]){
      expect(source).toContain(from);expect(()=>run(source.replace(from,to)),to).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("JIT and native AOT validate nested print scopes, exceptions, pointers, calls and method calls",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-ownership-test-"));
  try{
    for(const file of [rel,rel+".imports",flags]){
      const audit=auditProbe(dir,join(out,file+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"lint-ownership-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual([
        "DROPPING_REFERENCES 模組🦀::mem_drop 1 -","DROPPING_COPY_TYPES 模組🦀::mem_drop 1 -",
        "FORGETTING_REFERENCES 模組🦀::mem_forget 1 -","FORGETTING_COPY_TYPES 模組🦀::mem_forget 1 -",
        "DROPPING_REFERENCES 模組🦀::ptr_drop_in_place 1 true",
        "DROPPING_COPY_TYPES 模組🦀::ptr_drop_in_place_self 1 false",
        "UNDROPPED_MANUALLY_DROPS std","UNDROPPED_MANUALLY_DROPS core",
        "6 false","Error: printer failed false","true false","false"
      ]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

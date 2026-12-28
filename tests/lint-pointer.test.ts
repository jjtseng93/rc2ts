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
const rel="rustc_lint/src/ptr_nulls";

test("pointer guards resolve the actual expression walker and preserve argument order",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-pointer-"));
  try{
    const index=moduleIndex(compiler,dir,hostCfg());
    const file=join(compiler,rel+".rs"),dest=index.target(file),source=readFileSync(file,"utf8");
    const helper=join(compiler,"rustc_lint/src/utils.rs");
    const dep=readFileSync(join(out,"rustc_lint/src/utils.ts"),"utf8");
    for(const unavailable of [undefined,dep.replace("function peel_casts","function other")]){
      const r=index.resolver(file,dest,()=>unavailable,true);
      expect(()=>translate(source,dest,r)).toThrow();
    }
    const resolver=index.resolver(file,dest,path=>path===helper?dep:undefined,true);
    const run=(s:string)=>translate(s,dest,resolver);
    const ts=run(source);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    const changed=run(source.replaceAll("useless_check","pointer_check").replaceAll("arg_indices","positions")
      .replace("sym::ptr_const_is_null | sym::ptr_is_null","sym::ptr_is_null")
      .replace("&[0, 1], true","&[2, 0, 1], false").replace("| sym::ptr_replace","=> (&[3], false), sym::ptr_replace"));
    expect(changed).toContain("pointer_check(cx, receiver)");
    expect(changed).toContain("positions = [2, 0, 1]; are_zsts_allowed = false;");
    expect(changed).toContain("get_diagnostic_name(def_id), sym.ptr_is_null)");
    expect(changed).toContain("positions = [3]; are_zsts_allowed = false;");
    for(const [from,to] of [
      ["sym::ptr_replace","sym::ptr_read"],["sym::ptr_write","sym::unknown_function_123"],
      ["&[0, 1], true","&[-1, 1], true"],["&[0], false","&[0], flag"],
      ["break;","continue;"],[".is_1zst()",".is_zst()"],[".contains(null_span)",".contains(expr.span)"],
      ["RawPtr(ty, _mutbl)","RawPtr(ty, _)"],["ty::RawPtr","ty::Ref as RawPtr"],
      ["LintNeverReturnsNullPtr","MissingUnitAttr"],["e.peel_blocks()","e.other()"],
      ["Some(diag_item)","Some(other)"],["v == 0","v != 0"],["BinOpKind::Eq","BinOpKind::Ne"],
      ["[arg]","[arg, _]"],["NullPtrInline { null_span }","NullPtrInline { other }"]
    ]){
      expect(source).toContain(from);expect(()=>run(source.replace(from,to)),to).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("JIT and native AOT detect references, annotated calls, null bindings and ZST exceptions",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-pointer-test-"));
  try{
    for(const file of [rel,rel+".imports"]){
      const audit=auditProbe(dir,join(out,file+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"lint-pointer-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual([
        "USELESS_PTR_NULL_CHECKS 0 -","USELESS_PTR_NULL_CHECKS 1 -",
        "USELESS_PTR_NULL_CHECKS 2 方法🦀","USELESS_PTR_NULL_CHECKS 2 函式🌳",
        "INVALID_NULL_ARGUMENTS 0 -","INVALID_NULL_ARGUMENTS 1 -","INVALID_NULL_ARGUMENTS 0 -","INVALID_NULL_ARGUMENTS 0 -",
        "USELESS_PTR_NULL_CHECKS 1 -","USELESS_PTR_NULL_CHECKS 0 -","4"
      ]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

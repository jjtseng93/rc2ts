import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {MutableOption,Vec} from "../src/compat";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";

const compiler=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_lint/src/reference_casting";

test("layout expressions use translated walkers and exhaustive type alternatives",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-reference-"));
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
    const changed=run(source.replaceAll("is_ty_fully_unsafe_celled","is_covered")
      .replace("ty::UnsafeBinder(_) => false","ty::UnsafeBinder(_) => true"));
    expect(changed).toContain("is_covered(cx, inner_ty)");
    expect(changed).toMatch(/case ty.UnsafeBinder:\s*return true;/);
    for(const [from,to] of [
      ["ty::UnsafeBinder(_) => false,",""],["ty::Bound(..)","ty::Foreign(_)"],["ty::View(..)","ty::View(_)"],
      ["ty::View(..) => unimplemented!()","ty::View(..) => other()"],
      [".get_or_insert_with(",".get_or_insert("],["peel_casts(cx, init)","peel_casts(cx, expr)"],
      ["ptr_write_volatile","no_such_symbol_123"],["[arg_ptr, _arg_val]","[arg_ptr]"],
      ["Mutability::Not","Mutability::Mut"],[".has_concrete_skeleton()",".is_ref()"],
      ["from_size: from_ty_layout","from_size: to_ty_layout"],["is_unsized()","is_sized()"],
      ["depth + 1","depth + 2"],["skip_norm_wip()","other()"],[".iter().all(",".iter().any("],
      ["PartialEq, Eq","PartialEq"],["LayoutOf as _","Other as _"],[".recursion_limit().0",".recursion_limit().1"]
    ]){
      expect(source).toContain(from);expect(()=>run(source.replace(from,to)),to).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("JIT and Native AOT test lazy cast peeling, recursive fields, layout errors and u64 sizes",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-reference-test-"));
  try{
    for(const file of [rel,rel+".imports"]){
      const audit=auditProbe(dir,join(out,file+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"lint-reference-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual([
        "INVALID_REFERENCE_CASTING 1 true","size 4 1152921504606846976","2",
        "INVALID_REFERENCE_CASTING 0 false","size 4 1152921504606846976",
        "INVALID_REFERENCE_CASTING 1 false","INVALID_REFERENCE_CASTING 1 false","INVALID_REFERENCE_CASTING 1 false","20"
      ]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);


test("borrowed options only initialize once and slice all leaves the tail unconsumed",()=>{
  const memo=MutableOption.None<number>();
  let calls=0;
  expect(memo.get_or_insert_with(()=>calls++)).toBe(0);
  expect(memo.get_or_insert_with(()=>calls++)).toBe(0);
  expect(calls).toBe(1);
  expect(memo.take()).toBe(0);
  expect(memo.get_or_insert_with(()=>calls++)).toBe(1);
  expect(()=>MutableOption.None<number>().get_or_insert_with(()=>null!)).toThrow();
  const iter=Vec.as_slice([1,2,3]).iter();
  expect(iter.all(v=>v<2)).toBeFalse();
  expect(iter.next()).toBe(3);
  expect(iter.all(()=>false)).toBeTrue();
});

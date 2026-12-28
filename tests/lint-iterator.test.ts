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
const rel="rustc_lint/src/shadowed_into_iter";

test("explicit lint pass checks both edition statics and validates the adjusted receiver sequence",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-iterator-"));
  try{
    const index=moduleIndex(compiler,dir,hostCfg());
    const file=join(compiler,rel+".rs"),dest=index.target(file),source=readFileSync(file,"utf8");
    const resolver=index.resolver(file,dest,()=>undefined,true);
    const run=(s:string)=>translate(s,dest,resolver);
    const ts=run(source);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    const changed=run(source.replaceAll("is_ref_to_array","array_ref").replace('"[T; N]"','"陣列🦀"'));
    expect(changed).toContain("!array_ref(ty)");
    expect(changed).toContain('target = "陣列🦀"');
    for(const [from,to] of [
      ["derive(Copy, Clone)","derive(Copy)"],["impl_lint_pass!(","declare_lint_pass!("],
      ["impl_lint_pass!(ShadowedIntoIter","impl_lint_pass!(Other"],
      ["LangItem::IntoIterIntoIter","LangItem::Unknown"],["expr_ty(","type_of("],
      ["ty.boxed_ty()","ty.unboxed_ty()"],[".take_while(",".skip_while("],[".copied()",".cloned()"],
      ["idx == 0","idx == 1"],[".nth(1)",".nth(0)"],["MatchSource::ForLoopDesugar","MatchSource::Normal"],
      ["Call(path, [_])","Call(path, [_, ..])"],["is_some_and(Ty::is_slice)","is_some_and(Ty::is_array)"],
      ["start_span: expr.span","start_span: span"],["span.shrink_to_lo()","span.shrink_to_hi()"]
    ]){
      expect(source).toContain(from);expect(()=>run(source.replace(from,to)),to).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("JIT and native AOT retain both receiver and parent-chain suggestions",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-iterator-test-"));
  try{
    for(const file of [rel,rel+".imports"]){
      const audit=auditProbe(dir,join(out,file+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"lint-iterator-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual([
        "ARRAY_INTO_ITER true true [T; N] 2021 1",
        "BOXED_SLICE_INTO_ITER true true Box<[T]> 2024 1",
        "BOXED_SLICE_INTO_ITER true true Box<[T]> 2024 0",
        "BOXED_SLICE_INTO_ITER true true Box<[T]> 2024 1",
        "ARRAY_INTO_ITER true true [T; N] 2021 -1",
        "ARRAY_INTO_ITER true true [T; N] 2021 -1"
      ]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("take_while and position consume only through the first failed guard or successful test",()=>{
  const v=Vec.as_slice([1,2,3,4]);
  const iter=v.iter().copied(),seen:number[]=[];
  const taken=iter.take_while(n=>n<3);
  expect(taken.position(n=>{seen.push(n);return n===3;})).toBeNull();
  expect(taken.position(()=>true)).toBeNull();
  expect(seen).toEqual([1,2]);
  expect(iter.next()).toBe(4);
  expect(v.iter().copied().take_while(()=>true).position(n=>n===1)).toBe(0);
  expect(v.iter().copied().take_while(()=>true).position(n=>n===4)).toBe(3);
  expect(Vec.as_slice<number>([]).iter().take_while(()=>true).position(()=>true)).toBeNull();
});

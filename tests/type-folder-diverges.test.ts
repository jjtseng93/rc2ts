import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {Diverges as D,always,is_always,And,Or,AndEq,OrEq} from "../output/rustc_hir_typeck/src/diverges";

const root=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_hir_typeck/src/diverges";

test("whole-operand bindings follow checked enum and operator declarations",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-ops-"));
  try{
    const index=moduleIndex(root,dir,hostCfg(),new Map(),"../rust/library");
    const file=join(root,rel+".rs"),source=readFileSync(file,"utf8");
    const dest=index.target(file),resolver=index.resolver(file,dest,()=>undefined,true);
    const run=(s:string)=>translate(s,dest,resolver),ts=run(source);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    expect(ts).toContain("// Convenience impls for combining");
    await index.writePaths(new Map([[file,ts]]),true);
    const support=(base:string)=>readFileSync(join(base,rel+".ops.ts"),"utf8");
    expect(support(out)).toEqual(support(dir));
    const renamed=moduleIndex(root,dir,hostCfg(),new Map(),"../rust/library");
    expect(translate(source.replaceAll("Maybe","Unknown"),dest,renamed.resolver(file,dest,()=>undefined,true))).toContain("x(Self.Unknown)");
    const mirror=run(source.replace("x @ Self::Always { .. }, Self::Always { .. }","Self::Always { .. }, x @ Self::Always { .. }"));
    expect(mirror).toContain("[Self.Always({}), x(Self.Always({})), x]");
    for(const [from,to] of [
      ["use std::ops;","use other::ops;"],["rustc_span::Span","other::Span"],["derive(Copy, Clone","derive(Clone"],
      ["Maybe,","Maybe,Other,"],["span: Span,","span: u32,"],["Option<&'static str>","Option<String>"],
      ["impl ops::BitAnd for","impl other::BitAnd for"],["type Output = Self","type Output = bool"],
      ["x @ Self::Maybe","x @ Self::Other"],["x @ Self::Maybe, _","x @ Self::Maybe, x"],
      ["x @ Self::Maybe, _","Self::Maybe, _"],["*self & other","*self | other"],["*self | other","*self | *self"],
      ["custom_note: None","custom_note: Some(\"x\")"],["Diverges::WarnedAlways |","Diverges::Other |"]
    ]){
      expect(source).toContain(from);expect(()=>run(source.replace(from,to)),to).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("both operators, assignment and the selected span and note survive all combinations",()=>{
  const a=always(0xffff_ffff_ffff_ffffn),b=D.Always({span:3n,custom_note:"備註🦀"});
  const values=[D.Maybe,a,b,D.WarnedAlways];
  expect(a.kind==="Always"&&a.custom_note).toBeNull();
  for(let i=0;i<4;i++)for(let j=0;j<4;j++){
    const left=values[i],right=values[j],l={v:left},r={v:left};
    const min=(i===2&&j===1)?left:values[Math.min(i,j)];
    const max=(i===1&&j===2)?left:values[Math.max(i,j)];
    expect(And.bitand(left,right)).toBe(min);
    expect(Or.bitor(left,right)).toBe(max);
    AndEq.bitand_assign(l,right);OrEq.bitor_assign(r,right);
    expect(l.v).toBe(min);expect(r.v).toBe(max);
    expect(is_always(left)).toBe(i!==0);
  }
});

test("Native and JIT operate on real mutable cells and UTF-8 notes",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-ops-aot-"));
  try{
    for(const suffix of [".ts",".ops.ts"]){
      const r=auditProbe(dir,join(out,rel+suffix));expect(r.causes,r.log).toBe(0);
    }
    const entry=join(import.meta.dir,"type-folder-diverges-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const r=Bun.spawnSync(command);
      expect(r.exitCode,r.stderr.toString()).toBe(0);
      expect(r.stdout.toString().trim().split("\n")).toEqual(["Always WarnedAlways","11n 🦀 true","false"]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

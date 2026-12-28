import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {flagConstants} from "../src/folder-erasure";
import {moduleIndex} from "../src/modules";
import {groupEnd,hostCfg,rustTokens} from "../src/rust";
import {flagInfo} from "../src/bitflags";
import {importRules,type Rule} from "../src/macro-imports";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";

const root=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_middle/src/ty/erase_regions",flags="rustc_type_ir/src/flags.bits.TypeFlags";

import {bits} from "./type-folder-fixture";

test("combined flags are resolved, source queries are verified and the default folder is shared",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-erase-"));
  try{
    const dep=join(dir,"tracing-0.1.0"),flagsDir=join(dir,"bitflags-2.13.2");
    await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="tracing"\nversion="0.1.0"\nedition="2021"\n');
    await Bun.write(join(dep,"src/lib.rs"),"mod macros;");
    await Bun.write(join(dep,"src/macros.rs"),`
#[macro_export] macro_rules! debug {
  ($($t:tt)*) => { $crate::event!(target: module_path!(), $crate::Level::DEBUG, $($t)*) };
}`);
    await Bun.write(join(flagsDir,"Cargo.toml"),'[package]\nname="bitflags"\nversion="2.13.2"\nedition="2021"\n');
    await Bun.write(join(flagsDir,"src/lib.rs"),bits);
    const file=join(root,rel+".rs"),source=readFileSync(file,"utf8");
    const index=moduleIndex(root,dir,hostCfg(),undefined,undefined,[dep,flagsDir]);
    const dest=index.target(file),resolver=index.resolver(file,dest,()=>undefined,true);
    const run=(s:string)=>translate(s,dest,resolver);
    const ts=run(source);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    const ctx=resolver.recordIndex!();
    const projected=flagConstants(ctx,"TypeFlags",["HAS_FREE_REGIONS","HAS_BINDER_VARS"]);
    expect(similarity(projected.source,projected.ts)).toBeGreaterThanOrEqual(.6);
    expect(readFileSync(join(out,flags+".ts"),"utf8")).toEndWith(projected.ts);
    expect(()=>flagConstants(ctx,"TypeFlags",["MISSING"])).toThrow();
    expect(run(source.replaceAll("RegionEraserAndAnonymizerVisitor","BoundVariableEraser"))).toContain("new BoundVariableEraser(tcx)");
    for(const [from,to] of [
      ["use tracing::debug","use unknown::debug"],["ty.super_fold_with","ty.fold_with"],
      ["ty::ReBound","ty::ReStatic"],["anonymize_bound_vars","skip_binder"],["ty.has_infer()","ty.has_error()"],
      ["TypeFlags::HAS_FREE_REGIONS","TypeFlags::HAS_RE_PARAM"],["lifetimes.re_erased","lifetimes.re_static"],
      ["..*providers","..Default::default()"]
    ]){
      expect(source).toContain(from);expect(()=>run(source.replace(from,to)),to).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("JIT and Native AOT avoid recursion, preserve bound regions, call the query only when needed",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-erase-aot-"));
  try{
    for(const path of [rel,rel+".inputs",flags]){
      const audit=auditProbe(dir,join(out,path+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"type-folder-erase-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual([
        "true 0 0 0","true 1 1 2","true true","true 1 2 4","1 1 6 12","7 56 true"
      ]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("flag composition rejects dependency cycles, unbound constants and unverified forwarding",()=>{
  const declarations="pub struct Mask:u32 {const Both=Mask::A.bits()|Mask::B.bits();const B=1<<1;const A=1<<0;}";
  function verify(fields:string,source=bits){
    const defs=new Map<string,Rule[]>(),tokens=rustTokens(source);
    for(let i=0;i<tokens.length;i++){
      if(tokens[i]!=="macro_rules")continue;
      const open=i+3;
      defs.set(tokens[i+2],importRules(tokens.slice(open+1,groupEnd(tokens,open)-1)));
    }
    return flagInfo({source:fields,path:["bitflags","bitflags"],args:rustTokens(fields)},id=>defs.get(id),new Set(["u32"]));
  }
  const valid=verify(declarations);
  expect(valid?.bitOr).toBe(true);
  expect(valid?.ts).toContain("export const A = 1 << 0;\nexport const B = 1 << 1;\nexport const Both = A | B;");
  for(const change of ["NoSuch","Both"])expect(verify(declarations.replace("Mask::A","Mask::"+change))).toBeUndefined();
  expect(verify(declarations.replace("A=1<<0","A=Mask::Both.bits()"))).toBeUndefined();
  expect(verify(declarations.replace("|","&"))).toBeUndefined();
  expect(verify(declarations,bits.replace("self.0.bits()","0"))).toBeUndefined();
  expect(verify(declarations,bits.replace("self.0 | other.0","self.0 & other.0"))?.bitOr).toBe(false);
});

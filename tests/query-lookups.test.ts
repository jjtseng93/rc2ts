import {expect,test} from "bun:test";
import {existsSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {lookupPlan} from "../src/lookup-methods";
import {auditProbe,buildProbe} from "./native-audit";

const root=join(import.meta.dir,".."),out=join(root,"output");
const dir="rustc_middle/src/middle/lang_items";
const file=join(root,"compiler",dir+".rs"),target=join(out,dir+".ts");
const source=readFileSync(file,"utf8");

test("query methods and the translated lookup provider interoperate in JIT and Native",()=>{
  const temp=mkdtempSync(join(tmpdir(),"rc2ts-lookup-"));
  try{
    const ts=readFileSync(target,"utf8"),caller=join(import.meta.dir,"query-lookups-aot.ts");
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    expect(auditProbe(temp,target).causes).toBe(0);
    const native=buildProbe(temp,caller);
    expect(native.causes,native.log).toBe(0);
    for(const cmd of [[process.execPath,caller],[native.probe]]){
      const run=Bun.spawnSync(cmd,{cwd:root});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
    }
  }finally{rmSync(temp,{recursive:true,force:true});}
},90_000);

test("map and inverse arms resolve against table entries, not a fixed list of method names",()=>{
  const index=moduleIndex(join(root,"compiler"),out,hostCfg("arm64"));
  const r=index.resolver(file,target,p=>{
    const path=index.target(p);
    return existsSync(path)?readFileSync(path,"utf8"):undefined;
  },true);
  const render=(rs:string)=>lookupPlan(rustTokens(rs,true),r.recordIndex)?.body;
  expect(render(source)).toContain("return items.fn_once_trait()");
  for(const [from,to] of [["items.fn_trait()","items.no_such_getter()"],["LangItem::AsyncFn =>","LangItem::Unknown =>"],
    ["ClosureKind::FnOnce => items.","ClosureKind::FnMut => items."],[".is_some()",".is_none()"],
    ["Some(ty::ClosureKind::Fn)","Some(ty::ClosureKind::Unknown)"],[".emit_fatal(",".emit_warn("],
    ["PanicStrategy::Abort","PanicStrategy::Other"],["Asyncness::Yes","Asyncness::Unknown"]]){
    expect(source).toContain(from);
    expect(()=>render(source.replace(from,to))).toThrow();
  }
  const changed=render(source.replaceAll("as_lang_item","lookup").replace("items.fn_once_trait()","items.sized_trait()"));
  expect(changed).toContain("switch (this.lookup(id))");
  expect(changed).toContain("return items.sized_trait()");
},120_000);

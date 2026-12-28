import {expect,test} from "bun:test";
import {existsSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {checkPlan} from "../src/lookup-checks";
import {enumSlice} from "../src/lookup-static";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";

const root=join(import.meta.dir,".."),out=join(root,"output");
const dir="rustc_resolve/src/late/weak_lang_items";
const file=join(root,"compiler",dir+".rs"),target=join(out,dir+".ts");
const projection=join(out,"rustc_attr_ir/src/weak_lang_items.slice.ts");
const source=readFileSync(file,"utf8");

test("crate policy and error templates are observable through the runtime context",()=>{
  const temp=mkdtempSync(join(tmpdir(),"rc2ts-weak-"));
  try{
    expect(similarity(source,readFileSync(target,"utf8"))).toBeGreaterThanOrEqual(.6);
    for(const entry of [target,projection])expect(auditProbe(temp,entry).causes).toBe(0);
    const caller=join(import.meta.dir,"lookup-checks-aot.ts"),native=buildProbe(temp,caller);
    expect(native.causes,native.log).toBe(0);
    for(const cmd of [[process.execPath,caller],[native.probe]]){
      const run=Bun.spawnSync(cmd,{cwd:root});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
    }
  }finally{rmSync(temp,{recursive:true,force:true});}
},90_000);

test("project only the actual expanded static and its enum import",()=>{
  const index=moduleIndex(join(root,"compiler"),out,hostCfg("arm64"));
  const r=index.resolver(file,target,p=>{
    const path=index.target(p);
    return existsSync(path)?readFileSync(path,"utf8"):undefined;
  },true);
  const render=(rs:string)=>checkPlan(rustTokens(rs,true),r.recordIndex)!;
  const {input}=render(source),ts=readFileSync(projection,"utf8");
  expect(ts).toContain(input.projection.ts);
  expect(similarity(input.projection.rust,ts)).toBeGreaterThanOrEqual(.6);
  const scope=r.recordIndex!().scope,b=scope.find(["WEAK_LANG_ITEMS"])!,kind=scope.find(["LangItem"])!;
  const s=b.owner.source(),call=s.calls[0];
  function change(key:string){
    const row=call.row.map(t=>t==="PanicImpl"?key:t);
    const owner={...b.owner,source:()=>({...s,calls:[{...call,row}]})};
    return enumSlice({...b,owner},kind,input.variants);
  }
  expect(change("AsyncFnOnce").ts).toContain("[LangItem.AsyncFnOnce, LangItem.EhPersonality,]");
  expect(()=>change("Unknown")).toThrow();
  const revised=render(source.replaceAll("verify","validate").replace("eh_personality()","sized_trait()"));
  expect(revised.lines.join("\n")).toContain("validate(tcx, items);");
  expect(revised.lines.join("\n")).toContain("items.sized_trait()");
  for(const [from,to] of [["CrateType::Rlib","CrateType::Dylib"],[".is_none()",".is_some()"],
    ["missing.insert(item)","missing.remove(item)"],[".emit_err(",".emit_warn("],
    ["emit_err(MissingPanicHandler)","emit_err(MissingLangItem)"],[".name()",".variant_name()"],
    ["LangItem::PanicImpl","LangItem::Unknown"],["required(tcx, item)","true"]]){
    expect(source).toContain(from);
    expect(()=>render(source.replace(from,to))).toThrow();
  }
},120_000);

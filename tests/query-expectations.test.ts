import {expect,test} from "bun:test";
import {existsSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {expectationPlan} from "../src/query-expectations";
import {auditProbe,buildProbe} from "./native-audit";

const root=join(import.meta.dir,".."),out=join(root,"output");
const dir="rustc_lint/src/expect";
const file=join(root,"compiler",dir+".rs"),target=join(out,dir+".ts");
const source=readFileSync(file,"utf8");

test("stable and unstable expectation IDs canonicalize to the same pair across lint phases",()=>{
  const temp=mkdtempSync(join(tmpdir(),"rc2ts-expect-"));
  try{
    expect(similarity(source,readFileSync(target,"utf8"))).toBeGreaterThanOrEqual(.6);
    expect(auditProbe(temp,target).causes).toBe(0);
    const caller=join(import.meta.dir,"query-expectations-aot.ts"),native=buildProbe(temp,caller);
    expect(native.causes,native.log).toBe(0);
    for(const cmd of [[process.execPath,caller],[native.probe]]){
      const run=Bun.spawnSync(cmd,{cwd:root});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
    }
  }finally{rmSync(temp,{recursive:true,force:true});}
},90_000);

test("the capture and tuple-key query obey resolved types and preserve stable ordering",()=>{
  const index=moduleIndex(join(root,"compiler"),out,hostCfg("arm64"));
  const r=index.resolver(file,target,p=>{
    const path=index.target(p);
    return existsSync(path)?readFileSync(path,"utf8"):undefined;
  },true);
  const render=(rs:string)=>expectationPlan(rustTokens(rs,true),r.recordIndex)!;
  const {field}=render(source);
  expect(readFileSync(join(import.meta.dir,"query-expectations-aot.ts"),"utf8")).toContain("const tag="+field.index+";");
  const changed=render(source.replaceAll("canonicalize_id","canonical").replaceAll("expect_id","entry_id")
    .replaceAll("lint_checks","checks").replace("LintCheck(lints) => lints","LintCheck(xs) => xs"));
  expect(changed.body).toContain("canonical = (entry_id: LintExpectationId)");
  expect(changed.body).toContain("at(checks, id.lint_index)");
  expect(changed.body).toContain("entry_id.Stable");
  for(const [from,to] of [[".attr_id.attr_id",".attr_id"],[".unwrap()",".unwrap_or_default()"],
    ["LintCheck(lints)","LintCheckKind(lints)"],["=> lints","=> other"],[".lint_index as usize",".lint_index as u8"],
    ["expectation.lint_tool","expectation.reason"],["Some(filter)","None"],["Expectation { rationale, note }","Expectation { rationale, note:false }"]]){
    expect(source).toContain(from);
    expect(()=>render(source.replace(from,to))).toThrow();
  }
},120_000);

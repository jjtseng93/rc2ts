import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {deriveRegistration} from "./derivation";
import {insert} from "../output/rustc_middle/src/middle/resolve_bound_vars";
import {Cell,Set1} from "../output/rustc_middle/src/middle/resolve_bound_vars.api";

const root=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_middle/src/middle/resolve_bound_vars";
test("enum cell translation verifies the mutation guard, payloads, type inputs and derives",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-cell-"));
  try{
    const file=join(root,rel+".rs"),source=readFileSync(file,"utf8");
    const {targets}=sourceOptions(["--compiler-targets"]);
    const index=moduleIndex(root,dir,hostCfg(),await deriveRegistration(dir),"../rust/library",[],undefined,undefined,undefined,targets);
    const dest=index.target(file),resolver=index.resolver(file,dest,()=>undefined,true);
    const run=(s:string)=>translate(s,dest,resolver);
    const ts=run(source);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    expect(run(source.replaceAll("insert","add_member"))).toContain("export function add_member");
    expect(run(source.replace("StaticLifetime,", "StaticLifetime, Fresh(u32),"))).toContain("Fresh: u32");
    for(const [from,to] of [["*old == value","*old != value"],["Many,\n}","Many, Other,\n}"],["One(T)","One(u32)"],
      ["rustc_macros::","other::"],["pub defs:","pub defs: Extra,"],["ty::DebruijnIndex","ty::NoSuchIndex"]]){
      expect(()=>run(source.replace(from,to)),from).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
test("a failing equality implementation does not replace the old payload",()=>{
  class Arg { eq(_:this):boolean{ throw Error("eq"); } }
  const a=new Arg();
  const c=new Cell<{Empty:[],One:Arg,Many:[]}>(Set1.One(a));
  expect(()=>insert(c,new Arg())).toThrow("eq");
  expect(c.old).toBe(a);
  c.x=Set1.Many;
  expect(()=>c.old).toThrow("inactive payload");
});
test("enum assignment preserves equal payload identity under JIT and Native AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-cell-aot-"));
  try{
    for(const path of [rel,rel+".api"]){
      const audit=auditProbe(dir,join(out,path+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"type-folder-cell-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual(["One true 覆🌱 1","Many 2 0","One 對 StaticLifetime Static"]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

import {test,expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {similarity} from "../src/similarity";
import {buildProbe,auditProbe} from "./native-audit";

test("collector clones borrowed entries before rewriting and feeds the real cross-crate classifier",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-collector-"));
  try{
    const root=join(import.meta.dir,".."),path="rustc_attr_parsing/src/synthetic";
    const rs=await Bun.file(join(root,"compiler",path+".rs")).text();
    const out=join(root,"output",path+".ts"),ts=await Bun.file(out).text();
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.60);
    for(const comment of rs.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(comment);
    expect(ts).toContain("cfg.lower_spans(lower_span);");
    expect(ts).toContain("Attribute.Parsed(AttributeKind.CfgTrace(this.cfg_trace))");
    const audit=auditProbe(dir,out);
    expect(audit.causes,audit.log).toBe(0);
    const entry=join(import.meta.dir,"enum-collector-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      // Empty state, encoding decisions paired with output tags, nested
      // spans in source and clone, then both input spans in insertion order.
      expect(result.stdout.toString()).toBe("0\n0\n0 5\n0\n0 4\n1\n0 true\n5 6 13 12\n1\n4\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("generated attribute constructors preserve defaults, spans, levels and marker symbols",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-generated-"));
  try{
    const root=join(import.meta.dir,".."),path="rustc_attr_parsing/src/generated";
    const rs=await Bun.file(join(root,"compiler",path+".rs")).text();
    const out=join(root,"output",path),ts=await Bun.file(out+".ts").text();
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.60);
    for(const comment of rs.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(comment);
    const {DocAttribute}=await import("../output/rustc_attr_ir/src/data_structures.DocAttribute.defaults");
    const first=DocAttribute.default(),second=DocAttribute.default();
    expect(first.aliases).not.toBe(second.aliases);
    expect(first.cfg).not.toBe(second.cfg);
    expect(first.first_span as unknown).toBe(0n);
    expect(first.hidden).toBeNull();
    const ir=join(root,"output/rustc_attr_ir/src");
    for(const file of [out+".ts",out+".imports.ts",join(ir,"data_structures.DocAttribute.defaults.ts"),
      join(ir,"stability.PartialConstStability.levels.ts")]){
      const audit=auditProbe(dir,file);
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"enum-collector-generated-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString()).toBe(
        "3 0\n12 1\n20 0\n3\n31 1\n82 1\n111 0\nderive_const 143874\n152 1\n181 1\n179 1\n💡\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

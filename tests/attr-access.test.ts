import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";

const root=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_builtin_macros/src/cfg_accessible";
test("path modifiers require a verified template and a statically non-warning symbol",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-path-"));
  try{
    const index=moduleIndex(root,dir,hostCfg());
    const file=join(root,rel+".rs"),source=readFileSync(file,"utf8"),dest=index.target(file);
    const run=(s:string)=>translate(s,dest,index.resolver(file,dest,()=>undefined,true));
    const ts=run(source);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    const other=source.replaceAll("Expander","ResolverModifier").replaceAll("validate_input","parse_path")
      .replace('["path"]','["模組🦀", "path"]').replace("sym::cfg_accessible","sym::feature");
    const alternate=moduleIndex(root,dir,hostCfg());
    const emitted=translate(other,dest,alternate.resolver(file,dest,()=>undefined,true));
    expect(emitted).toContain("class ResolverModifier implements MultiItemModifier");
    expect(emitted).toContain('list: Some(["模組🦀", "path"])');
    expect(emitted).toContain("parse_path(ecx, meta_item)");
    expect(emitted).toContain("sym.feature");
    for(const [before,after] of [
      ["sym::cfg_accessible","sym::missing_symbol"],["sym::cfg_accessible","name"],
      ...["test","bench","link","doc"].map(key=>["sym::cfg_accessible","sym::"+key]),
      ["ecx.resolver.cfg_accessible","ecx.resolver.unknown"],["Default::default()","Default::new()"],
      ["UnspecifiedPath(mi.span)","NoSuchVariant(mi.span)"],["HasArguments(mi.span)","HasArguments(nmi.span())"],
      ["CfgAccessibleIndeterminate","CfgAccessibleInvalid"],["check_builtin_meta_item","emit_malformed_attribute"],
      ["if ecx.force_mode","if !ecx.force_mode"],["Retry(item)","Ready(Vec::new())"]
    ]){
      expect(source).toContain(before);expect(()=>run(source.replace(before,after)),after).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("path expansion, retries, diagnostics and template alternatives in JIT and Native AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-path-consumer-"));
  try{
    for(const file of [rel,rel+".imports","rustc_attr_ir/src/attr.AttrPath","rustc_attr_ir/src/attr.path",
      "rustc_lint_defs/src/lib.Applicability","rustc_attr_parsing/src/validate_attr.imports","rustc_attr_parsing/src/validate_attr.error"]){
      const audit=auditProbe(dir,join(out,file+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"attr-access-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual([
        "keep",
        "omit",
        "retry",
        "1 cannot determine whether the path is accessible or not",
        "keep",
        "1 `cfg_accessible` path is not specified",
        "7 multiple `cfg_accessible` paths are specified",
        "7 `cfg_accessible` path cannot be a literal",
        "omit omit omit",
        "7 `cfg_accessible` path cannot accept arguments",
        "keep",
        "1 malformed `cfg_accessible` attribute input",
        "#[cfg_accessible(path)] true",
        "emit",
        "InvalidAttrUnsafe 7 模組🦀 true",
        "omit",
        "7 malformed `example` attribute input",
        "#![example = \"字\"]|#![example(apple)]|#![example(模組🦀)] true",
        "for more information, visit <🦀>",
        "emit"
      ]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

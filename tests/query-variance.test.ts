import {expect,test} from "bun:test";
import {existsSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {varianceQuery} from "../src/query-variance";
import {similarity} from "../src/similarity";
import {BufferString,std} from "../src/compat";
import {auditProbe,buildProbe} from "./native-audit";

const root=join(import.meta.dir,".."),out=join(root,"output"),compiler=join(root,"compiler");
const query="rustc_hir_analysis/src/variance/dump";
test("zip stops at the shorter slice and pop removes one Unicode scalar",()=>{
  for(const [left,right] of [[[1,2],[3]],[[1],[3,4]]]){
    const rows:number[]=[];
    std.iter.zip(left,right).for_each((a,b)=>rows.push(a+b));
    expect(rows).toEqual([4]);
  }
  const buf=BufferString.with_capacity(4);
  buf.push_str("測試🦀");
  expect(buf.pop()).toBe("🦀");
  expect(buf.pop()).toBe("試");
  expect(buf.pop()).toBe("測");
  expect(buf.pop()).toBeUndefined();
});
test("crate and owner attributes dispatch diagnostics in query order, including parent type arguments",()=>{
  const temp=mkdtempSync(join(tmpdir(),"rc2ts-variance-"));
  try{
    const entry=join(out,query+".ts");
    expect(similarity(readFileSync(join(compiler,query+".rs"),"utf8"),readFileSync(entry,"utf8"))).toBeGreaterThanOrEqual(.6);
    expect(auditProbe(temp,entry).causes).toBe(0);
    const caller=join(import.meta.dir,"query-variance-aot.ts"),native=buildProbe(temp,caller);
    expect(native.causes,native.log).toBe(0);
    for(const cmd of [[process.execPath,caller],[native.probe]]){
      const run=Bun.spawnSync(cmd,{cwd:root});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
    }
  }finally{rmSync(temp,{recursive:true,force:true});}
},90000);
test("query lowering validates the constructor, attribute kinds, zip inputs and match arms",()=>{
  const file=join(compiler,query+".rs"),source=readFileSync(file,"utf8");
  for(const arch of ["arm64","x64"]){
    const index=moduleIndex(compiler,out,hostCfg(arch));
    const r=index.resolver(file,index.target(file),p=>{
      const path=index.target(p);
      return existsSync(path)?readFileSync(path,"utf8"):undefined;
    },true);
    const render=(rs:string)=>{
      const result=varianceQuery(rustTokens(rs,true),r.recordIndex,"@rc2ts/compat");
      if(!result)throw SyntaxError("unsupported query");
      return result;
    };
    const ts=render(source);
    expect(ts).toContain("const RustcDumpVariancesOfOpaques = 134;");
    expect(ts).toContain("const RustcDumpVariances = 133;");
    const renamed=render(source.replaceAll("format_variances","describe").replaceAll("crate_items =","all_items =")
      .replaceAll("in crate_items.","in all_items.").replace("DefKind::Enum","DefKind::Mod"));
    expect(renamed).toContain("of all_items.owners()");
    expect(renamed).toContain('case "Mod":');
    expect(renamed).toContain("describe(tcx, id.def_id)");
    for(const [from,to] of [["identity_for_item","for_item"],["zip(variances","zip(generics"],
      ["DefKind::Enum","DefKind::Missing"],["DefKind::Enum","DefKind::Ctor"],
      ["RustcDumpVariancesOfOpaques","NotAnAttribute"],[".pop();",".clear();"],
      ["GenericArgs, TyCtxt","GenericArg, TyCtxt"],["{variance:?}","{arg}"]]){
      expect(()=>render(source.replace(from,to))).toThrow();
    }
  }
},120000);

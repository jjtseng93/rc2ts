import {expect,test} from "bun:test";
import {existsSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {tableQueries} from "../src/query-tables";
import {auditProbe,buildProbe} from "./native-audit";

const root=join(import.meta.dir,".."),out=join(root,"output"),compiler=join(root,"compiler");
const query="rustc_passes/src/canonical_symbols";
test("ordered foreign symbols retain parent generics, both assertions, interned keys and duplicate diagnostics",()=>{
  const temp=mkdtempSync(join(tmpdir(),"rc2ts-instance-"));
  try{
    const ts=readFileSync(join(out,query+".ts"),"utf8");
    expect(similarity(readFileSync(join(compiler,query+".rs"),"utf8"),ts)).toBeGreaterThanOrEqual(.6);
    for(const path of [query,"rustc_middle/src/ty/generic_args.GenericArgs","rustc_middle/src/ty/instance.Instance"]){
      expect(auditProbe(temp,join(out,path+".ts")).causes).toBe(0);
    }
    const caller=join(import.meta.dir,"query-instances-aot.ts"),native=buildProbe(temp,caller);
    expect(native.causes,native.log).toBe(0);
    for(const cmd of [[process.execPath,caller],[native.probe]]){
      const run=Bun.spawnSync(cmd,{cwd:root});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
    }
  }finally{rmSync(temp,{recursive:true,force:true});}
},90_000);

test("foreign-item helpers follow real impls, not an arbitrary constructor or attribute",()=>{
  const file=join(compiler,query+".rs"),source=readFileSync(file,"utf8");
  for(const arch of ["arm64","x64"]){
    const index=moduleIndex(compiler,out,hostCfg(arch));
    const r=index.resolver(file,index.target(file),p=>{
      const path=index.target(p);
      return existsSync(path)?readFileSync(path,"utf8"):undefined;
    },true);
    const render=(rs:string)=>{
      const result=tableQueries(rustTokens(rs,true),r.recordIndex,"@rc2ts/compat");
      if(!result)throw SyntaxError("unsupported query");
      return result;
    };
    const ts=render(source);
    expect(ts).toContain("const RustcCanonicalSymbol = 103;");
    expect(ts).toContain("canonical_symbols.set(symbol, item_def_id)");
    const changed=render(source.replaceAll("collect_item","register").replaceAll("observe_item","inspect")
      .replaceAll("fid","item"));
    expect(changed).toContain("register(tcx, canonical_symbols, symbol_name, item.owner_id.to_def_id())");
    for(const [from,to] of [["RustcCanonicalSymbol","RustcDiagnosticItem"],["::new_raw(","::mono("],
      ["identity_for_item","for_item"],[".to_def_id(), GenericArgs",", GenericArgs"],[".set(",".get("],
      [".iter() {",".values() {"],[".foreign_items()",".owners()"],["sym::rustc_attrs","sym::missing_feature_42"]]){
      expect(source).toContain(from);
      expect(()=>render(source.replace(from,to))).toThrow();
    }
  }
},120_000);

import {expect,test} from "bun:test";
import {existsSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {tableQueries} from "../src/query-tables";
import {auditProbe,buildProbe} from "./native-audit";
import {DiagnosticItems} from "../output/rustc_attr_ir/src/diagnostic_items";

const root=join(import.meta.dir,".."),out=join(root,"output"),compiler=join(root,"compiler");
const table="rustc_attr_ir/src/diagnostic_items",query="rustc_passes/src/diagnostic_items";
test("two-way map keys are structural, preserve full u32 pairs and copy DefId values",()=>{
  const t=new DiagnosticItems(),max=0xffff_fe00;
  const a={krate:max,index:max},b={krate:max,index:max-1};
  t.id_to_name.insert(a,"🪴");
  t.id_to_name.insert(b,"草");
  expect(t.id_to_name.get({...a})).toBe("🪴");
  expect(t.id_to_name.get({...b})).toBe("草");
  expect(t.name_to_id.insert("🪴",a)).toBeNull();
  a.index=0;
  expect(t.name_to_id.insert("🪴",b)).toEqual({krate:max,index:max});
  expect(t.name_to_id.iter()).toHaveLength(1);
});

test("local owners and visible crates produce primary and conditional duplicate messages",()=>{
  const temp=mkdtempSync(join(tmpdir(),"rc2ts-tables-"));
  try{
    for(const path of [table,query]){
      const target=join(out,path+".ts");
      expect(similarity(readFileSync(join(compiler,path+".rs"),"utf8"),readFileSync(target,"utf8"))).toBeGreaterThanOrEqual(.6);
      expect(auditProbe(temp,target).causes).toBe(0);
    }
    const caller=join(import.meta.dir,"query-tables-aot.ts"),native=buildProbe(temp,caller);
    expect(native.causes,native.log).toBe(0);
    for(const cmd of [[process.execPath,caller],[native.probe]]){
      const run=Bun.spawnSync(cmd,{cwd:root});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
    }
  }finally{rmSync(temp,{recursive:true,force:true});}
},90_000);

test("list attribute captures, iteration and updates require matching providers",()=>{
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
    expect(ts).toContain("const RustcDiagnosticItem = 118;");
    const changed=render(source.replaceAll("collect_item","register").replaceAll("observe_item","inspect")
      .replaceAll("item_def_id","current").replaceAll("attrs, RustcDiagnosticItem(name) => name","attrs, RustcDiagnosticItem(key) => key"));
    expect(changed).toContain("register(tcx, diagnostic_items, name, owner.to_def_id())");
    expect(changed).toContain("current.krate !== original_def_id.krate");
    for(const [from,to] of [["RustcDiagnosticItem(name)","Unknown(name)"],["=> name","=> other"],[".insert(",".get("],
      ["original_def_id !=","original_def_id =="],[".hir_span_if_local(item_def_id)",".hir_span_if_local(original_def_id)"],
      ["is_user_visible_dep","is_visible"],[".chain(",".zip("],[".owners()",".items()"],["sym::rustc_attrs","sym::missing_feature_42"]]){
      expect(source).toContain(from);
      expect(()=>render(source.replace(from,to))).toThrow();
    }
  }
},120_000);

import {test,expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {translationIndex} from "../src/main";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {AppendVec,ScanRows,ScopedSet} from "../src/filtered-sequence";
import {similarity} from "../src/similarity";
import {buildProbe,auditProbe} from "./native-audit";

test("filter_map and map are consumed together, once, including zero",()=>{
  const source=new ScanRows<number>(),target=new AppendVec<number>(),events:string[]=[];
  for(const n of [0,1,2])source.push(n);
  const values=source.iter().filter_map(i=>{events.push("f"+i);return i===1?null:i;})
    .map(i=>{events.push("m"+i);return i+1;});
  expect(events).toEqual([]);
  target.extend(values);
  target.extend(values);
  expect(target.iter()).toEqual([1,3]);
  expect(events).toEqual(["f0","m0","f1","f2","m2"]);
  const keys=new ScopedSet();
  const key=(owner:number,local:number)=>({owner:{def_id:{local_def_index:owner}},local_id:{index:()=>local}});
  expect(keys.insert(key(0,1))).toBe(true);
  expect(keys.insert(key(0,1))).toBe(false);
  expect(keys.contains(key(1,1))).toBe(false);
  expect(keys.contains(key(0,1))).toBe(true);
});

test("nested variant arms and graph indices follow the local helper and reject unresolved fields",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-filter-"));
  try{
    const root=join(import.meta.dir,".."),path="rustc_mir_transform/src/coverage/from_mir";
    const compiler=join(root,"compiler"),file=join(compiler,path+".rs");
    const rs=await Bun.file(file).text(),out=join(root,"output",path+".ts");
    const ts=await Bun.file(out).text();
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.60);
    for(const comment of rs.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(comment);
    const index=translationIndex(compiler,dir,hostCfg("x64"));
    const run=(source:string)=>translate(source,index.target(file),index.resolver(file,index.target(file),()=>undefined,true));
    const edited=run(rs.replaceAll("filtered_statement_span","from_event").replaceAll("raw_spans","found"));
    expect(edited).toContain("filter_map(stmt => from_event(hir_info, stmt))");
    expect(edited).toContain("return found;");
    for(const invalid of [rs.replace("::Expr","::Unknown"),rs.replace("::Expr","::ImplicitElse"),
      rs.replace("nodes_to_ignore","other_nodes"),rs.replace("iter_enumerated","other_order")])
      expect(()=>run(invalid)).toThrow();
    const audit=auditProbe(dir,out);
    expect(audit.causes,audit.log).toBe(0);
    const entry=join(import.meta.dir,"filtered-records-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString()).toBe("0 1\n1 40\n1 80\n1 1\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

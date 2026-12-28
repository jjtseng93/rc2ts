import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {folderMethods} from "../src/folder-methods";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";

const root=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_infer/src/infer/resolve",fold="rustc_type_ir/src/fold";

test("both folder defaults and every concrete override are checked against the source",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-fold-"));
  try{
    const file=join(root,rel+".rs"),source=readFileSync(file,"utf8");
    const index=moduleIndex(root,dir,hostCfg());
    const dest=index.target(file),resolver=index.resolver(file,dest,()=>undefined,true);
    const run=(s:string)=>translate(s,dest,resolver);
    const ts=run(source);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    const ctx=resolver.recordIndex!(),owner=ctx.scope.find(["TypeFolder"])!.owner;
    const projected=folderMethods(ctx,owner);
    expect(similarity(projected.rust,projected.ts)).toBeGreaterThanOrEqual(.6);
    expect(readFileSync(join(out,fold+".folder.ts"),"utf8")).toEndWith(projected.ts);
    const d=owner.source().items.get("TypeFolder")!;
    const before=d.row;
    try{
      d.row=before.map(t=>t==="super_fold_with"?"fold_with":t);
      expect(()=>folderMethods(ctx,owner)).toThrow();
    }finally{d.row=before;}
    expect(run(source.replaceAll("FullTypeResolver","RecursiveFolder"))).toContain("new RecursiveFolder(infcx)");
    expect(run(source.replace("region resolution not performed","未解析🦀"))).toContain("未解析🦀");
    for(const [from,to] of [
      ["rustc_span::bug","other::bug"],["TyInt(vid)","Ty(vid)"],["shallow_resolve(t)","shallow_resolve(ct)"],
      ["!t.has_non_region_infer()","!t.has_infer()"],["ty::ReVar","ty::ReStatic"],
      ["InferConst::Fresh","InferConst::Var"],[".resolve_region(",".guess_region("],
      ["t.try_super_fold_with(self)","t.try_fold_with(self)"]
    ]){
      expect(source).toContain(from);expect(()=>run(source.replace(from,to)),to).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("JIT and Native AOT resolve variables, preserve fast paths, and report unbound types and constants",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-fold-aot-"));
  try{
    for(const path of [rel,rel+".inputs",fold+".folder",fold+".inputs"]){
      const audit=auditProbe(dir,join(out,path+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"type-folder-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual([
        "true true","0","4 2","true true true","7 4","Ty 7","TyInt 7","TyFloat 7","Const 8",
        "true","true","Error: region resolution not performed",
        "Error: Unexpected type in full type resolver: 變數🦀","Error: Unexpected const in full const resolver: 變數🦀"
      ]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

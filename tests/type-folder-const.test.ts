import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {constantCreation} from "../src/constant-folders";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {deriveRegistration} from "./derivation";
import {bits} from "./type-folder-fixture";

const root=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_middle/src/ty/abstract_const",ctor="rustc_type_ir/src/sty/consts";

test("constant folders require verified derives, complete alias matches and the actual error constructor",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-const-"));
  try{
    const flagsDir=join(dir,"bitflags-2.13.2");
    await Bun.write(join(flagsDir,"Cargo.toml"),'[package]\nname="bitflags"\nversion="2.13.2"\nedition="2021"\n');
    await Bun.write(join(flagsDir,"src/lib.rs"),bits);
    const file=join(root,rel+".rs"),source=readFileSync(file,"utf8");
    const {targets}=sourceOptions(["--compiler-targets"]);
    const index=moduleIndex(root,dir,hostCfg(),await deriveRegistration(dir),"../rust/library",[flagsDir],undefined,undefined,undefined,targets);
    const dest=index.target(file),resolver=index.resolver(file,dest,()=>undefined,true);
    const run=(s:string)=>translate(s,dest,resolver);
    const ts=run(source);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    const ctx=resolver.recordIndex!(),owner=ctx.scope.find(["Const"])!.owner.find(["ir","Const"])!.owner;
    const projected=constantCreation(ctx,owner);
    expect(similarity(projected.rust,projected.ts)).toBeGreaterThanOrEqual(.6);
    expect(readFileSync(join(out,ctor+".create.ts"),"utf8")).toEndWith(projected.ts);
    const src=owner.source();
    for(const key of ["new_error","mk_ct_from_kind","Error"]){
      const implementations=src.implementations.map(d=>({...d,row:d.row.map(k=>k===key?"other":k)}));
      expect(()=>constantCreation(ctx,{...owner,source:()=>({...src,implementations})}),key).toThrow();
    }
    expect(run(source.replaceAll("Expander","NestedFolder"))).toContain("new NestedFolder(self)");
    expect(run(source.replaceAll("HAS_CONST_ALIAS","HAS_TY_PARAM"))).toContain("ty.TypeFlags.HAS_TY_PARAM");
    for(const [from,to] of [
      ["use rustc_macros::","use other::"],["TyDecodable, TyEncodable, StableHash","TyDecodable, Unknown, StableHash"],
      ["ty::AliasConstKind::Free","ty::AliasConstKind::Anon"],["HAS_CONST_ALIAS","MISSING_FLAG"],
      ["ct.super_fold_with(self)","ct.fold_with(self)"],["ct.super_fold_with(self)","ct.stable_hash(cx,h)"],
      ["ty::Const::new_error(self.tcx, e)","ty::Const::new_error(self.tcx, c)"],
      ["return bac.fold_with(self);","return c.fold_with(self);"],["Ok(None) => c","Ok(None) => ct"]
    ]){
      expect(source).toContain(from);expect(()=>run(source.replace(from,to)),to).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("JIT and Native AOT expand each alias kind after region erasure and preserve diagnostics",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-const-aot-"));
  try{
    for(const path of [rel,rel+".inputs",rel+".ty",ctor+".create",ctor+".inputs"]){
      const audit=auditProbe(dir,join(out,path+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"type-folder-const-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual([
        "true 0 1","5 5 5 0","true 6","true 7 1"
      ]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

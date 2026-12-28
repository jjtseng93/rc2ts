import {test,expect} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {Vec} from "../src/linked";
import {hostCfg} from "../src/rust";
import {moduleIndex} from "../src/modules";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {deriveRegistration} from "./derivation";
import {auditProbe,buildProbe} from "./native-audit";

test("reverse filter_map is lazy and uses forward indices",()=>{
  const rows=Vec.new<string>();
  expect(rows.last().map_or("空",()=>{throw Error("unexpected mapping");})).toBe("空");
  for(const item of ["🍓","𠮷","🌈","🦀"])rows.push(item);
  const seen:number[]=[];
  const iter=rows.iter().enumerate().rev().filter_map((index,value)=>{
    seen.push(index);return index%2?null:value;
  });
  expect(seen).toEqual([]);
  expect(iter.next()).toBe("🌈");
  expect(seen).toEqual([3,2]);
  expect(iter.next()).toBe("🍓");
  expect(iter.next()).toBeNull();
  expect(iter.next()).toBeNull();
  expect(seen).toEqual([3,2,1,0]);
  expect(rows.last().map_or("空",v=>v)).toBe("🦀");
});

test("sequence accessors validate derive origins and reject unimplemented operations",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-sequences-"));
  try{
    const root=join(import.meta.dir,"../compiler"),{targets}=sourceOptions(["--compiler-targets"]);
    const file=join(root,"rustc_middle/src/hir/place.rs"),source=readFileSync(file,"utf8");
    const index=moduleIndex(root,dir,hostCfg("arm64"),await deriveRegistration(dir),"../rust/library",[],undefined,undefined,undefined,targets);
    const entry=index.target(file),r=index.resolver(file,entry,()=>undefined,true);
    const run=(rs:string)=>translate(rs,entry,r);
    const ts=run(source);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.60);
    expect(ts).toContain(".iter().enumerate().rev().filter_map(");
    expect(ts).toContain("Place.ty_before_projection(self, index)");
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    expect(run(source.replaceAll("PlaceWithHirId","TrackedPlace").replaceAll("deref_tys","selected_types"))).toContain("selected_types<$tcx>");
    for(const [old,value] of [
      ["use rustc_macros::","use other_macros::"],
      ["TyEncodable, TyDecodable, StableHash","TyDecodable, CopyOther, StableHash"],
      ["self.base_ty } else","self.base_ty.fold_with(folder) } else"],
      ["projection_index - 1","projection_index + 1"],
      ["ProjectionKind::Deref ==","ProjectionKind::Field =="],
      ["|proj| proj.ty","|proj| proj.ty.visit_with(visitor)"],
      ["|proj| proj.ty","|proj| proj.ty.encode(encoder)"],
      ["|proj| proj.ty","|proj| proj.ty.stable_hash(cx,h)"],
    ]){
      const altered=source.replace(old,value);
      expect(altered).not.toBe(source);
      expect(()=>run(altered)).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("sequence construction and dereference types through generated JIT and native callers",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-sequences-"));
  try{
    for(const name of ["place","place.imports"]){
      const audit=auditProbe(dir,join(import.meta.dir,"../output/rustc_middle/src/hir",name+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"record-sequences-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString()).toBe("true true\ntrue true\ntrue true true\ntrue\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

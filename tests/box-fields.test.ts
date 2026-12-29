import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {run} from "./box-fields-aot";

test("mutable field visitors bind the definition queries, local edits and projection sequence",()=>
  verifyPass("elaborate_box_derefs",(source,gen)=>{
    const ts=gen(source.replaceAll("ElaborateBoxDerefs","展開箱子")
      .replaceAll("ElaborateBoxDerefVisitor","訪問者")
      .replaceAll("build_ptr_tys","建構指標")
      .replaceAll("boxed_ty)","容器內容)").replaceAll(", boxed_ty",", 容器內容")
      .replace("base, elem","前綴, 投影").replace("base.ty","前綴.ty")
      .replace("base.projection","前綴.projection").replaceAll(" = elem"," = 投影").replace("(elem)","(投影)")
      );
    for(const text of ["展開箱子","訪問者","建構指標","base:前綴","elem:投影",".boxed_ty()"])expect(ts).toContain(text);
    for(const [from,to] of [
      ["FieldIdx::ZERO","FieldIdx::ONE"],["owned_box()","sized_trait()"],
      ["new_imm_ptr","new_mut_ptr"],["PatternKind::NotNull","PatternKind::Range"],["Operand::Copy","Operand::Move"],
      ["self.super_place(place, context, location);",""],["visitor.patch.apply(body);",""],
      ["body.basic_blocks.as_mut_preserves_cfg()","body.basic_blocks.as_mut()"],
      ["new_projections.push(PlaceElem::Deref);",""],["base.projection.to_vec()","vec![]"]
    ]){
      const changed=source.replaceAll(from,to);
      expect(changed).not.toBe(source);
      expect(()=>gen(changed)).toThrow();
    }
  }),180_000);

test("absent owned_box, nested dereference, and malformed wrappers",()=>{
  expect(run(1)).toBe(0);
  expect(run(0)).toBe(6);
  expect(()=>run(2)).toThrow("expected Box to contain Unique");
  expect(()=>run(3)).toThrow("expected Unique to contain Nonnull");
});

test("Derefer then ElaborateBoxDerefs on the same MIR run under JIT and Native AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-mir-fields-")),root=resolve(import.meta.dir,"..");
  try{
    for(const file of ["rustc_middle/src/ty/sty.ptr","rustc_mir_transform/src/elaborate_box_derefs"]){
      const {log,causes}=auditProbe(dir,join(root,"output",file+".ts"));
      expect(causes,log).toBe(0);
    }
    for(const [name,expected] of [["box-fields","0 6"],["box-mixed","5 5\n0 6"]]){
      const entry=join(import.meta.dir,name+"-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const result=Bun.spawnSync(cmd,{cwd:dir});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString().trim()).toBe(expected);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

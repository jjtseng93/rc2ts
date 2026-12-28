import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {capture,compute,first,second,aliasTy,Input} from "./required-aot";

test("MIR and predicate collectors keep the original walk order and gate",()=>
  verifyPass("required_consts",(source,gen)=>{
    const renamed=gen(source.replaceAll("RequiredConstsVisitor","常量收集").replaceAll("WhereClauseConstCollector","條件子句")
      .replaceAll("bb_data","基本區塊").replaceAll("add_where_clause_consts","新增子句")
      .replace("fn visit_const(","// 子節點 🦀\n    fn visit_const("));
    for(const name of ["常量收集","條件子句","基本區塊","新增子句","子節點 🦀"])expect(renamed).toContain(name);
    for(const [from,to] of [
      ["reverse_postorder","postorder"],["*constant","constant"],["is_required_const()","is_zero()"],
      ["if !tcx.features()","if tcx.features()"],["instantiate_identity","instantiate"],
      ["ct.super_visit_with(self);",""],["!ct.has_escaping_bound_vars()","ct.has_escaping_bound_vars()"],
      ["ConstKind::Alias","ConstKind::Value"],["skip_normalization","normalize"],
      ["set_required_consts","set_mentioned_items"],["user_ty: None","user_ty: Some(id)"]
    ]){
      const changed=source.replaceAll(from,to);
      expect(changed).not.toBe(source);
      expect(()=>gen(changed)).toThrow();
    }
  }),180_000);

const expected="c0c2c1?s?kas?ks?kas:0:1:12:13 c0c2c1:0:1";
test("unreachable constants are skipped and escaping aliases still recurse",()=>{
  expect(compute(true)+" "+compute(false)).toBe(expected);
  const items=capture(true);
  expect(items.length).toBe(4);
  for(const [i,ct] of [first,second].entries()){
    const item=items[i+2];
    expect(item.user_ty).toBeNull();
    if(item.const_.tag!=="Ty")throw Error("wrong MIR constant");
    expect(item.const_.data[0]).toBe(aliasTy);
    expect(item.const_.data[1]).toBe(ct);
  }
  const stmt=new Input().at(0).statements[0].kind;
  if(stmt.kind!=="Assign"||stmt.Assign.rvalue.kind!=="Use")throw Error("missing input");
  const operand=stmt.Assign.rvalue.Use[0];
  if(operand.tag!=="Constant")throw Error("wrong operand");
  expect(items[0]).not.toBe(operand.payload);
  expect(items[0].const_).toBe(operand.payload.const_);
});

test("required constants, postorder and reachability run together on JIT and Native AOT",()=>{
  const root=resolve(import.meta.dir,".."),dir=mkdtempSync(join(tmpdir(),"rc2ts-required-"));
  try{
    for(const name of ["required_consts","required_consts.api"]){
      const {log,causes}=auditProbe(dir,join(root,"output/rustc_mir_transform/src/"+name+".ts"));
      expect(causes,log).toBe(0);
    }
    for(const file of ["required-aot.ts","required-mixed-aot.ts"]){
      const entry=join(import.meta.dir,file),{probe,log,causes}=buildProbe(dir,entry);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const result=Bun.spawnSync(cmd,{cwd:dir});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString().trim()).toBe(expected);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

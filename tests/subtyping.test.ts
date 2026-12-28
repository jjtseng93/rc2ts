import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {run} from "./subtyping-aot";
import {Subtyper} from "../output/rustc_mir_transform/src/add_subtyping_projections";
import {span,ty} from "./mir-handles";

const root=resolve(import.meta.dir,"..");

test("the assignment visitor binds mutable slots and applies deferred coercions",()=>
  verifyPass("add_subtyping_projections",(source,gen)=>{
    const changed=gen(source.replaceAll("SubTypeChecker","型別檢查").replaceAll("Subtyper","插入轉換")
      .replaceAll("place_ty","位置型別").replaceAll("rval_ty","值型別").replace("not part","🦀 not part"));
    for(const text of ["class 型別檢查","class 插入轉換","位置型別","值型別","🦀"])expect(changed).toContain(text);
    for(const [before,after] of [
      ["rvalue.is_generic_reborrow()","false"],["place_ty != rval_ty","place_ty == rval_ty"],
      ["rvalue.clone()","*rvalue"],["CastKind::Subtype","CastKind::Transmute"],
      ["Operand::Move","Operand::Copy"],["checker.patcher.apply(body);",""],
      ["as_mut_preserves_cfg","as_mut"],["erase_and_anonymize_regions(rval_ty)","erase_and_anonymize_regions(place_ty)"]
    ]){
      const invalid=source.replace(before,after);
      expect(invalid).not.toBe(source);
      expect(()=>gen(invalid)).toThrow();
    }
  }),180_000);


test("skip deref temps, generic reborrows and equal erased types, otherwise insert the original before its cast",()=>{
  const pass=new Subtyper();
  expect(pass.name()).toBe("Subtyper");
  expect(pass.profiler_name()).toBe("mir_pass_subtyper");
  const {body,calls}=run();
  const locals=body.local_decls,blocks=body.basic_blocks.as_mut_preserves_cfg();
  expect(calls).toBe(10);
  expect(locals.length).toBe(7);
  expect(blocks.map(b=>b.statements.length)).toEqual([7,3,0]);
  function assignment(bb:number,i:number){
    const {kind}=blocks[bb].statements[i];
    if(kind.kind!=="Assign")throw Error("expected assignment");
    return kind.Assign;
  }
  for(const [bb,i,target,source,temp] of [[0,0,0,1,4],[0,5,1,0,5],[1,1,1,0,6]]){
    const before=assignment(bb,i),after=assignment(bb,i+1);
    expect(Number(before.lhs.local)).toBe(temp);
    expect(before.lhs.projection.length).toBe(0);
    expect(Number(before.rvalue.CopyForDeref?.local)).toBe(source);
    expect(Number(after.lhs.local)).toBe(target);
    if(after.rvalue.kind!=="Cast")throw Error("expected cast");
    const cast=after.rvalue.Cast;
    expect(cast[0]).toEqual({tag:"Subtype"});
    expect(cast[1]).toEqual({tag:"Move",payload:before.lhs});
    expect(cast[2]).toBe(locals[target].ty);
    expect(locals[temp].ty).toBe(locals[source].ty);
    expect(locals[temp].source_info.span).toBe(span);
  }
  expect(locals[2].ty).not.toBe(ty);
  expect(assignment(0,2).rvalue.kind).toBe("CopyForDeref");
  expect(assignment(0,3).rvalue.kind).toBe("CopyForDeref");
  expect(assignment(0,4).rvalue.kind).toBe("Reborrow");
  expect(assignment(1,0).rvalue.kind).toBe("CopyForDeref");
});

test("the mutable visitor, const branch pass and patch queue run in JIT and Native AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-subtype-"));
  try{
    for(const id of ["add_subtyping_projections","add_subtyping_projections.api"]){
      const {log,causes}=auditProbe(dir,join(root,"output/rustc_mir_transform/src/"+id+".ts"));
      expect(causes,log).toBe(0);
    }
    const {body,calls}=run();
    const snapshot=JSON.stringify([calls,body.local_decls.length,body.basic_blocks.as_mut_preserves_cfg()]);
    for(const [file,want] of [["subtyping-aot.ts",snapshot],["subtyping-mixed-aot.ts","10\n10 7 3"]]){
      const entry=join(import.meta.dir,file),{probe,log,causes}=buildProbe(dir,entry);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const result=Bun.spawnSync(cmd,{cwd:dir});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString().trim()).toBe(want);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

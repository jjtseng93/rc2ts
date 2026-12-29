import {expect,test} from "bun:test";
import {mkdtempSync,rmSync,readFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {RemoveZsts} from "../output/rustc_mir_transform/src/remove_zsts";
import {ty,ConstValue,rustc_span,type TyCtxt} from "../output/rustc_mir_transform/src/remove_zsts.api";
import {Assignment} from "../output/rustc_mir_transform/src/patch.inputs";
import type {GenericArgs,Ty} from "../output/rustc_middle/src/mir/mod.mut";
import type {VariantIdx} from "types/rustc_abi";
import type {CastKind} from "types/rustc_middle/mir/syntax";
import {Address,Copy,Context,Frame,data,stmt,id,run} from "./zst-aot";

test("ZST pass checks coroutine cycles, address observability and statement side effects",()=>
  verifyPass("remove_zsts",(source,gen)=>{
    const renamed=gen(source.replaceAll("RemoveZsts","零大小型別").replaceAll("Replacer","替換器")
      .replaceAll("known_to_be_zst","確定為零").replaceAll("place_for_ty","目的地"));
    for(const name of ["零大小型別","替換器","確定為零","目的地"])expect(renamed).toContain(name);
    for(const [from,to] of [
      ["mir_opt_level() >= 1","mir_opt_level() > 1"],[".is_coroutine()",".is_enum()"],
      ["Some(0) = len","Some(1) = len"],[".is_safe_to_remove()",".is_unsafe()"],
      ["&& place_for_ty.is_indirect()","&& !place_for_ty.is_indirect()"],
      ["statement.make_nop(true)","statement.make_nop(false)"],["ConstValue::ZeroSized","ConstValue::Uninit"],
      ["self.super_statement(statement, loc);",""],
    ]){
      const changed=source.replaceAll(from,to);
      expect(changed).not.toBe(source);
      expect(()=>gen(changed)).toThrow();
    }
  }),180_000);

const expected="Constant,Nop,Nop,Nop,Copy,Copy,StorageLive,StorageDead,Constant,Nop,Nop,Nop,Constant,Nop,Nop,Nop,Constant,Nop,Nop,Nop,Constant,Nop,Nop,Nop,Copy,Copy,StorageLive,StorageDead,Constant,Nop,Nop,Const,Place,Const,Const,Const,Const,Place";
test("operands become ZeroSized constants but direct assignments and existing constants survive",()=>{
  expect(run()).toBe(expected);
  const frame=new Frame(),cx=new Context();
  const slots=frame.basic_blocks.entry.statements;
  const place=new Address(0,true);
  slots.push(stmt({kind:"SetDiscriminant",place,variant_index:0 as VariantIdx}),stmt({kind:"PlaceMention",PlaceMention:place}));
  const cast:[CastKind,Copy,Ty<unknown>]=[{} as CastKind,new Copy(new Address(1)),frame.local_decls[0].ty];
  const rhs={kind:"Cast" as const,Cast:cast,is_safe_to_remove(){return false;}};
  slots.push(stmt({kind:"Assign",Assign:new Assignment(place,rhs)}));
  const existing=slots[28].kind;
  new RemoveZsts().run_pass(cx as Context&TyCtxt<unknown>,frame);
  expect(frame.basic_blocks.count).toBe(1);
  expect(slots.slice(-3).map(s=>s.kind.kind)).toEqual(["Nop","Nop","Assign"]);
  expect(slots[28].kind).toBe(existing);
  const first=slots[0].kind;
  if(first.kind!=="Assign"||first.Assign.rvalue.kind!=="Use")throw Error("missing assignment");
  const op=first.Assign.rvalue.Use[0];
  if(op.tag!=="Constant"||op.payload.const_.tag!=="Val")throw Error("missing constant");
  expect(op.payload.span).toBe(rustc_span.DUMMY_SP);
  expect(op.payload.const_.data[0]).toBe(ConstValue.ZeroSized);
  expect(op.payload.const_.data[1]).toBe(frame.local_decls[0].ty);
});
test("coroutines bypass all block and layout queries",()=>{
  const frame=new Frame(),cx=new Context();
  cx.decl=data({tag:ty.Coroutine,Coroutine:[id,{} as GenericArgs<unknown>]});
  new RemoveZsts().run_pass(cx as Context&TyCtxt<unknown>,frame);
  expect(cx.queries).toBe(0);
  expect(frame.basic_blocks.count).toBe(0);
});
test("ZST replacements with the mutable MIR visitor and edit queue",()=>{
  const root=resolve(import.meta.dir,".."),dir=mkdtempSync(join(tmpdir(),"rc2ts-zst-"));
  try{
    const api=readFileSync(join(root,"output/rustc_mir_transform/src/remove_zsts.api.ts"),"utf8");
    const key=api.match(/rustc_middle\/mir\/visit\/([0-9a-f]+)/)?.[1];
    expect(key).toBeDefined();
    for(const name of ["rustc_middle/src/mir/visit.mut","rustc_middle/src/mir/visit.mut."+key,"rustc_middle/src/mir/visit.walk."+key,
        "rustc_mir_transform/src/remove_zsts","rustc_mir_transform/src/remove_zsts.api"]){
      const {log,causes}=auditProbe(dir,join(root,"output/"+name+".ts"));
      expect(causes,log).toBe(0);
    }
    for(const file of ["zst-aot.ts","zst-mixed-aot.ts","zst-instance-aot.ts","zst-visitor-aot.ts"]){
      const entry=join(import.meta.dir,file),{probe,log,causes}=buildProbe(dir,entry);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const result=Bun.spawnSync(cmd,{cwd:dir});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString().trim()).toBe((file==="zst-visitor-aot.ts"?"3 blocks, 2 copies, 1 temporary, CFG preserved\n":file==="zst-instance-aot.ts"?"instance\n":"")+expected);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

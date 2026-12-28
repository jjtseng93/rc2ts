import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {collect} from "./mentions-aot";
import {MentionedItems} from "../output/rustc_mir_transform/src/mentioned_items";

test("collecting MIR hooks keep match arms, deref order, span captures and ownership",()=>
  verifyPass("mentioned_items",(source,gen)=>{
    const renamed=gen(source.replaceAll("MentionedItems","提及").replaceAll("callee_ty","呼叫型別")
      .replaceAll("fn_ty","函數型別").replaceAll("may_involve_vtable","或需虛表"));
    for(const name of ["提及","提及Visitor","呼叫型別","函數型別","或需虛表"])expect(renamed).toContain(name);
    for(const [from,to] of [
      ["builtin_deref(true)","builtin_deref(false)"],["ty::Str | ty::Slice(..)","ty::Str"],
      ["self.super_terminator(terminator, location);",""],["self.super_rvalue(rvalue, location);",""],
      ["PointerCoercion::ClosureFnPointer","PointerCoercion::ReifyFnPointer"],
      ["InlineAsmOperand::SymFn","InlineAsmOperand::Const"],["value.const_.ty()","value.ty()"],
      ["visitor.visit_body(body);",""],[".set_mentioned_items(",".set_required_consts("],
      ["span: span()","span: DUMMY_SP"],["PassPolicy::Required","PassPolicy::Optional"],
    ]){
      const changed=source.replaceAll(from,to);
      expect(changed).not.toBe(source);
      expect(()=>gen(changed)).toThrow();
    }
  }),180_000);

const expected="UnsizeCast:2 Closure:3 Fn:4 Fn:100 Drop:200 Fn:300 Fn:400";
test("spanned casts, call sites and symbols retain source order and duplicates",()=>{
  const pass=new MentionedItems();
  expect(pass.name()).toBe("MentionedItems");
  expect(pass.profiler_name()).toBe("mir_pass_mentioned_items");
  expect(collect()).toBe(expected);
});

test("spanned visitor with recursive traversal runs on JIT and Native AOT",()=>{
  const root=resolve(import.meta.dir,".."),dir=mkdtempSync(join(tmpdir(),"rc2ts-mentions-"));
  try{
    for(const name of ["mentioned_items","mentioned_items.api"]){
      const {log,causes}=auditProbe(dir,join(root,"output/rustc_mir_transform/src/"+name+".ts"));
      expect(causes,log).toBe(0);
    }
    for(const file of ["mentions-aot.ts","mentions-mixed-aot.ts"]){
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

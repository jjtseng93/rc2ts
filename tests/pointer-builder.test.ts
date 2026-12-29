import {test,expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {PassCtx} from "../output/rustc_mir_transform/src";
import {CheckNull} from "../output/rustc_mir_transform/src/check_null";
import {CheckAlignment} from "../output/rustc_mir_transform/src/check_alignment";
import {ub_checks} from "../output/rustc_session/src/session.partial";
import {Session,CompilerInput} from "../src/interface";
import type {Checked} from "../output/rustc_mir_transform/src/check_pointers.checks";

for(const [file,pass] of [["check_null","CheckNull"],["check_alignment","CheckAlignment"]]){
  test("typed MIR callback "+pass,()=>verifyPass(file,(source,gen)=>{
    const changed=gen(source.replaceAll(pass,"檢查位址").replaceAll("thin_ptr","細指標"));
    expect(changed).toContain("class 檢查位址");
    expect(changed).toContain("細指標");
    for(const [from,to] of [
      ["ctx.ub_checks()","true"],["CastKind::Transmute","CastKind::PtrToPtrExtra"],
      ["user_ty: None","user_ty: Some(0)"],["source_info.span","source_info.scope"],
      ["LocalDecl::with_source_info","LocalDecl::new"],
      ...(file==="check_null"?[["UnOp::Not","UnOp::Neg"],["MutatingUseContext::Borrow","MutatingUseContext::Store"]]:
        [["tcx.types.i8","tcx.types.i16"],["< Align::MAX","<= Align::MAX"]]),
    ]){
      const text=source.replaceAll(from,to);
      expect(text).not.toBe(source);
      expect(()=>gen(text)).toThrow();
    }
  }),240_000);
}

test("UB checks are a session setting, independent of MIR optimization",()=>{
  class EnabledSession extends Session{
    ub_checks(){return ub_checks(this);}
  }
  const session=new EnabledSession({input:CompilerInput.Str("🦀.rs","")});
  const ctx=new PassCtx(session as unknown as ConstructorParameters<typeof PassCtx>[0],0) as Checked<unknown>;
  for(const pass of [new CheckNull(),new CheckAlignment()]){
    for(const enabled_by_default of [false,true]){
      session.opts.debug_assertions=enabled_by_default;
      expect(pass.policy(ctx)).toEqual({Optional:{enabled_by_default}});
    }
  }
});

test("both pointer builders use the same reverse walker and emit executable MIR descriptions",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-address-"));
  try{
    const file=resolve(import.meta.dir,"pointer-builder-aot.ts");
    const {probe,causes}=buildProbe(dir,file);
    expect(causes).toBe(0);
    for(const cmd of [[process.execPath,file],[probe]]){
      const run=Bun.spawnSync(cmd,{cwd:dir});
      expect(run.exitCode).toBe(0);
      expect(run.stdout.toString().trim()).toBe("checked");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

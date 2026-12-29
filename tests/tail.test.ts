import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {PassCtx} from "../output/rustc_mir_transform/src";
import {Vec} from "../src/flow";
import type {Session} from "../output/rustc_session/src/session.types";
import {MirStripDebugInfo} from "../output/rustc_session/src/config.MirStripDebugInfo.enum";
import {TailCopyToMove} from "../output/rustc_mir_transform/src/tail_copy_to_move";
import {run} from "./tail-aot";
import type {Statement} from "../output/rustc_mir_dataflow/src/impls/borrowed_locals.imports";
import type {BasicBlockData} from "../output/rustc_mir_dataflow/src/framework/@direction";

test("reverse tail scans keep policy, predecessor and final-use guards",()=>
  verifyPass("tail_copy_to_move",(source,gen)=>{
    const renamed=gen(source.replaceAll("TailCopyToMove","移動檢查")
      .replaceAll("TailState","尾端狀態").replaceAll("used_after","後續使用"));
    for(const name of ["移動檢查","尾端狀態","後續使用"])expect(renamed).toContain(name);
    for(const [from,to] of [
      ["mir_opt_level() >= 2","mir_opt_level() > 2"],["used_after.insert(RETURN_PLACE);",""],
      ["state.used_after.clone()","state.used_after"],["first.is_none()","first.is_some()"],
      ["debug_assert_eq!(target, state.block);",""],["!used_after.contains","used_after.contains"],
      ["if borrowed.contains","if !borrowed.contains"],["operands.iter_mut().rev()","operands.iter_mut()"],
    ]){
      const changed=source.replaceAll(from,to);
      expect(changed).not.toBe(source);
      expect(()=>gen(changed)).toThrow();
    }
  }),180_000);

const expected="Move,Move,Copy,Copy,Copy,Copy,Copy,Copy,Move,Move,Copy,Copy,Copy,Copy,Move,Copy,Copy";
test("typed dataflow, return place, borrowed writes, drop, index, indirect and aggregate operands",()=>{
  type IsAny<T>=0 extends (1&T)?true:false;
  const erased:[IsAny<Statement<unknown>>,IsAny<BasicBlockData<unknown>["statements"][number]>]=[false,false];
  expect(erased).toEqual([false,false]);
  const pass=new TailCopyToMove();
  for(const level of [0,1,2,3]){
    for(const flag of [true,false]){
      const session=Object.assign({} as Session,{
        opts:{unstable_opts:{mir_enable_passes:new Vec<[string,boolean]>([]),mir_preserve_ub:false,
          mir_strip_debuginfo:MirStripDebugInfo.None,mir_move_elimination:flag}},
        mir_opt_level:()=>level,emit_lifetime_markers:()=>true,
      });
      expect(pass.policy(new PassCtx(session,level))).toEqual({Optional:{enabled_by_default:level>=2&&flag}});
    }
  }
  expect(run()).toBe(expected);
});
test("tail pass executes with borrowed_locals and the edit queue",()=>{
  const root=resolve(import.meta.dir,".."),dir=mkdtempSync(join(tmpdir(),"rc2ts-tail-"));
  try{
    for(const name of ["rustc_mir_dataflow/src/impls/borrowed_locals",
        "rustc_mir_transform/src/tail_copy_to_move","rustc_mir_transform/src/tail_copy_to_move.api"]){
      const {log,causes}=auditProbe(dir,join(root,"output/"+name+".ts"));
      expect(causes,log).toBe(0);
    }
    for(const file of ["tail-aot.ts","tail-mixed-aot.ts"]){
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

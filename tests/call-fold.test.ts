import {test,expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {similarity} from "../src/similarity";
import {buildProbe,auditProbe} from "./native-audit";

test("one argument intrinsic lowering uses actual language items and the normal successor only",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-call-fold-"));
  try{
    const root=join(import.meta.dir,".."),path="rustc_mir_transform/src/lower_slice_len";
    const src=await Bun.file(join(root,"compiler",path+".rs")).text();
    const out=join(root,"output",path);
    const ts=await Bun.file(out+".ts").text();
    expect(similarity(src,ts)).toBeGreaterThanOrEqual(.60);
    expect(ts).toContain("language_items.slice_len_fn()");
    expect(ts).toContain("arg.node.clone()");
    expect(ts).toContain("new EnumPair(UnOp.PtrMetadata, arg.node.clone())");
    expect(ts).toContain("Box.new(new Pair(destination, r_value))");
    const syntax=join(root,"output/rustc_middle/src/mir/syntax.api.ts");
    const types=await Bun.file(syntax).text();
    expect(types).toContain("UnaryOp: [EnumPair<UnOp, Operand<$tcx>>]");
    expect(types).toContain("BinaryOp: [BinOp, Box<Pair<Operand<$tcx>, Operand<$tcx>>>]");
    expect(types).toContain("Ref: [Region<$tcx>, BorrowKind, Place<$tcx>]");
    for(const file of [out+".ts",out+".imports.ts",syntax]){
      const {causes,log}=auditProbe(dir,file);
      expect(causes,log).toBe(0);
    }
    const entry=join(import.meta.dir,"call-fold-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const run=Bun.spawnSync(command);
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      // No item means no callee lookup. With an item, only the four
      // normal single-arg calls with a target get to query the operand.
      expect(run.stdout.toString()).toBe("0 0\n4 1\nGoto 0 Assign UnaryOp Move\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

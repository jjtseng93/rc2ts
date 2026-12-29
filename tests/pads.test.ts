import {test,expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {Block,Frame,cx,run} from "./pads-aot";
import {RemoveNoopLandingPads} from "../output/rustc_mir_transform/src/remove_noop_landing_pads";
import {TerminatorKind} from "../output/rustc_mir_transform/src/patch.inputs";

import {bits} from "./type-folder-fixture";

test("postorder collects cleanup targets without replacing a live drop",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-pad-flags-")),flags=join(dir,"bitflags-2.13.2");
  try{
    await Bun.write(join(flags,"Cargo.toml"),'[package]\nname="bitflags"\nversion="2.13.2"\nedition="2021"\n');
    await Bun.write(join(flags,"src/lib.rs"),bits);
    await verifyPass("remove_noop_landing_pads",(source,gen)=>{
      const renamed=gen(source.replaceAll("RemoveNoopLandingPads","移除")
        .replaceAll("find_noop_landing_pads_for_instance","搜尋").replaceAll("bbdata","區塊"));
      for(const key of ["移除","搜尋","區塊"])expect(renamed).toContain(key);
      for(const [from,to] of [
        [".unwinds()",".aborts()"],["!has_resume","has_resume"],["*target !=","*target =="],
        ["*unwind = UnwindAction::Continue","*unwind = UnwindAction::Unreachable"],
        ["place.as_local().is_some()","place.as_local().is_none()"],["ShimKind::DropGlue(_, None)","ShimKind::DropGlue(_, Some(_))"],
        ["traversal::postorder(body)","traversal::preorder(body)"],
      ]){
        const changed=source.replaceAll(from,to);
        expect(changed).not.toBe(source);
        expect(()=>gen(changed)).toThrow();
      }
    },"../rust/library",[flags]);
  }finally{rmSync(dir,{recursive:true,force:true});}
},240_000);

test("a body without resume is unchanged",()=>{
    expect(run()).toBe("5,4,UnwindResume,4");
    const block=new Block(TerminatorKind.Return);
    block.is_cleanup=false;
    const body=new Frame([block]);
    new RemoveNoopLandingPads<unknown>().run_pass(cx,body);
    expect(body.basic_blocks.len()).toBe(1);
    expect(body.at(body.basic_blocks.iter_enumerated()[0].bb).terminator.kind).toEqual(TerminatorKind.Return);
});
test("real patch and monomorphic instance paths use the same pass",()=>{
    const root=resolve(import.meta.dir,".."),dir=mkdtempSync(join(tmpdir(),"rc2ts-pads-"));
    const name="rustc_mir_transform/src/remove_noop_landing_pads";
    try{
        for(const file of [name,name+".api","rustc_middle/src/ty/instance.mir","rustc_middle/src/ty/instance.dispatch"]){
            const {causes,log}=auditProbe(dir,join(root,"output/"+file+".ts"));
            expect(causes,log).toBe(0);
        }
        for(const mixed of [false,true]){
            const entry=join(import.meta.dir,mixed?"pads-mixed-aot.ts":"pads-aot.ts");
            const {probe,causes,log}=buildProbe(dir,entry);
            expect(causes,log).toBe(0);
            for(const cmd of [[process.execPath,entry],[probe]]){
                const result=Bun.spawnSync(cmd,{cwd:dir});
                expect(result.exitCode,result.stderr.toString()).toBe(0);
                expect(result.stdout.toString().trim()).toBe("5,4,UnwindResume,4"+(mixed?"\nreused":""));
            }
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},140_000);

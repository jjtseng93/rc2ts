import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {run} from "./drop-moves-aot";
import {AddMovesForPackedDrops} from "../output/rustc_mir_transform/src/add_moves_for_packed_drops";
import {onTrace} from "../src/flow";

test("MIR drop moves bind alignment, checked constructors, thin_vec and the real edit queue",()=>
  verifyPass("add_moves_for_packed_drops",(source,gen)=>{
    const renamed=gen(source.replaceAll("AddMovesForPackedDrops","搬移")
      .replaceAll("add_move_for_packed_drop","搬運").replaceAll("storage_dead_block","收尾")
      .replaceAll("bb","區塊").replace('debug!("搬運(', 'debug!("釋放🦀('));
    for(const name of ["搬移","搬運","收尾","區塊","釋放🦀"])expect(renamed).toContain(name);
    for(const [from,to] of [
      ["is_some()","is_none()"],["WithRetag::Yes","WithRetag::No"],["Operand::Move","Operand::Copy"],
      ["data.is_cleanup","false"],["drop,\n        }","drop: None,\n        }"],["thin_vec!","vec!"],
      ["patch.apply(body);",""],["let temp = patch.new_temp","let temp = patch.new_local"],
      ["TerminatorKind::goto(target)","TerminatorKind::goto(loc.block)"]
    ]){
      const changed=source.replace(from,to);
      expect(changed).not.toBe(source);
      expect(()=>gen(changed)).toThrow();
    }
  }),180_000);

test("an unaligned projected drop moves once and keeps unwind, cleanup, replacement and async edges",()=>{
  const pass=new AddMovesForPackedDrops();
  expect(pass.name()).toBe("AddMovesForPackedDrops");
  expect(pass.profiler_name()).toBe("mir_pass_add_moves_for_packed_drops");
  const traces:string[]=[];
  const stop=onTrace(({pattern})=>traces.push(pattern));
  try{
    expect(run(true,true,false)).toBe(4);
    expect(run(true,true,true)).toBe(1);
    expect(run(false,true,false)).toBe(0);
    expect(run(true,false,true)).toBe(4);
    expect(traces.filter(t=>t.startsWith("add_move_for_packed_drop("))).toHaveLength(2);
  }finally{stop();}
});

test("packed drops work in isolation and together with other MIR passes under JIT and Native AOT",()=>{
  const root=resolve(import.meta.dir,".."),dir=mkdtempSync(join(tmpdir(),"rc2ts-drop-"));
  try{
    for(const name of ["add_moves_for_packed_drops","add_moves_for_packed_drops.api"]){
      const {log,causes}=auditProbe(dir,join(root,"output/rustc_mir_transform/src/"+name+".ts"));
      expect(causes,log).toBe(0);
    }
    for(const [file,want] of [["drop-moves-aot.ts","4 1 0 4"],["drop-moves-mixed-aot.ts","10\n10 7 3\n5 4\n4 0"]]){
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

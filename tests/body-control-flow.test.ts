import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {standardFixture} from "./body-standard-fixture";
import {auditProbe,buildProbe} from "./native-audit";

const modules={ops:"pub enum ControlFlow<B,C=()>{Continue(C),Break(B),}"};
const source=`
use std::ops::ControlFlow as Flow;
pub fn select(value:u32, accept:bool)->Flow<u32> {
    if accept {Flow::Break(value)} else {Flow::Continue(())}
}
pub fn decode(value:Flow<u32>)->u32 {
    match value {
        Flow::Continue(())=>99,
        Flow::Break(n)=>n,
    }
}
pub fn signal(stop:bool)->Flow<(),()>{
    if stop {Flow::Break(())} else {Flow::Continue(())}
}
pub fn stopped(value:Flow<()>) -> bool { matches!(value,Flow::Break(_)) }
pub fn until<F>(values:&[u32], mut op:F)->bool where F:FnMut(u32)->Flow<()>{
    for &n in values {
        let control=op(n);
        if matches!(control,Flow::Break(_)){ return true; }
    }
    false
}`;
test("ControlFlow with a unit continuation distinguishes unit, zero and a missing break",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-flow-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {ts,out,target,cfg,main}=await standardFixture(dir,source,arch,{modules});
      expect(ts).toContain("ControlFlow as Flow");
      expect(ts).toContain("Flow.Break(value)");
      expect(ts).toContain("Flow.Break(null)");
      expect(ts).toContain("Flow.Continue()");
      await Bun.write(main,`
import {select,decode,signal,stopped,until} from "./src/subject";
let calls=0;
function visit(value:number){calls++;return signal(value===2);}
console.log(decode(select(0,true)),decode(select(3,false)),decode(select(11,true)));
console.log(stopped(signal(true)),stopped(signal(false)),until([0,1,2,3],visit),calls,until([],visit));`);
      const a=auditProbe(dir,target,cfg);
      expect(a.causes,a.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const command of [[process.execPath,main],[probe]]){
        const result=Bun.spawnSync(command,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe("0 99 11\ntrue false true 3 false\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);
test("ControlFlow validates the original declaration, branch types and nested payloads",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-flow-invalid-"));
  try{
    for(const rs of [
      source.replace("Flow<(),()>","Flow<(),u32>"),
      source.replace("Flow::Break(value)","Flow::Break(true)"),
      source.replace("Flow::Break(())","Flow::Break()"),
      source.replace("Flow::Continue(())","Flow::Continue(42)"),
      source.replace("Flow::Break(n)","Flow::Wrong(n)"),
      source.replace("Flow::Continue(())=>99,",""),
      source+"pub fn bad(v:Flow<Flow<u32>>)->bool{true}",
    ])await expect(standardFixture(dir,rs,"arm64",{modules})).rejects.toThrow(SyntaxError);
    for(const ops of [modules.ops.replace("C=()","C=u32"),modules.ops.replace("Break(B)","Break(C)")]){
      await expect(standardFixture(dir,source,"arm64",{modules:{ops}})).rejects.toThrow(SyntaxError);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
});

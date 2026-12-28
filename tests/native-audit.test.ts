import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {auditProbe,buildProbe} from "./native-audit";

function explain(log:string){
  return log.split("\n").filter(s=>s.startsWith('{"')).map(s=>JSON.parse(s));
}
test("report-only Native AOT audits retain the executable build's diagnostics",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"probe-report-"));
  try{
    const entry=join(dir,"slot.ts");
    await Bun.write(entry,`function read(item:{id:string;count:number},key:string) {
  Reflect.deleteProperty(item,key);
  return item.id;
}
console.log(read({id:"檢查🦀",count:2},Bun.argv[2]??"count"));
`);
    const full=buildProbe(dir,entry,null);
    const run=Bun.spawnSync([full.probe]);
    expect(run.exitCode,run.stderr.toString()).toBe(0);
    expect(run.stdout.toString().trim()).toBe("檢查🦀");
    rmSync(full.probe);
    const audit=auditProbe(dir,entry,null);
    expect(audit.causes).toBe(full.causes);
    expect(explain(audit.log)).toEqual(explain(full.log));
  }finally{rmSync(dir,{force:true,recursive:true});}
},60_000);

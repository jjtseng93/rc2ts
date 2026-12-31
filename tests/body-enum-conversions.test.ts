import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";

const model=`
pub mod plan;
pub mod consumer;
pub use plan::Schedule;
#[derive(Copy,Clone)]
pub struct Duration { value:u64 }
impl Duration {
    pub fn from_millis(input: impl TryInto<u64>)->Duration {
        let millis:u64=input.try_into().ok().unwrap();
        Duration { value:millis }
    }
    pub fn millis(self)->u64 { self.value }
    pub fn micros(self)->u64 {
        #[cold]
        fn overflow(millis:u64)->! { panic!("duration {millis} overflows microseconds") }
        self.millis().checked_mul(1000).unwrap_or_else(||overflow(self.millis()))
    }
}
#[derive(Copy,Clone)]
pub enum Period {
    Second, TwoSeconds, FiveSeconds, TenSeconds, FifteenSeconds, ThirtySeconds,
    Minute, TwoMinutes, FiveMinutes, TenMinutes, FifteenMinutes, HalfHour,
    Hour, TwoHours, HalfDay, Day,
}
impl Period {
    #[inline]
    pub fn interval(self)->Duration {
        use Period::*;
        match self {
            Second=>Duration::from_millis(1000),
            TwoSeconds=>Duration::from_millis(2000),
            FiveSeconds=>Duration::from_millis(5000),
            TenSeconds=>Duration::from_millis(10000),
            FifteenSeconds=>Duration::from_millis(15000),
            ThirtySeconds=>Duration::from_millis(30000),
            Minute=>Duration::from_millis(60000),
            TwoMinutes=>Duration::from_millis(120000),
            FiveMinutes=>Duration::from_millis(300000),
            TenMinutes=>Duration::from_millis(600000),
            FifteenMinutes=>Duration::from_millis(900000),
            HalfHour=>Duration::from_millis(1800000),
            Hour=>Duration::from_millis(3600000),
            TwoHours=>Duration::from_millis(7200000),
            HalfDay=>Duration::from_millis(43200000),
            Day=>Duration::from_millis(86400000),
        }
    }
}
`;
const plan=`
use crate::{Period,Duration};
#[derive(Copy,Clone)]
pub struct Schedule { pub period:Period, pub delay:Duration }
impl Schedule {
    pub fn new(period:Period,delay:Duration)->Self { Self {period,delay} }
}
`;
const consumer=`
use crate::Period as Rate;
pub fn micros(rate:Rate)->u64 { rate.interval().micros() }
pub fn millis(rate:&Rate)->u64 { rate.interval().millis() }
`;
async function setup(dir:string,arch:string,input=model,root=plan){
  const app=join(dir,"timer"),file=join(app,"src/consumer.rs"),out=join(dir,arch);
  await Bun.write(join(app,"Cargo.toml"),'[package]\nname="timer"\nedition="2024"\n');
  await Bun.write(join(app,"src/lib.rs"),input);
  await Bun.write(join(app,"src/plan.rs"),root);
  await Bun.write(file,consumer);
  const index=moduleIndex(app,out,hostCfg(arch,"linux")),target=index.target(file);
  const r=index.resolver(file,target,()=>undefined,true);
  return {out,file,target,index,emit:()=>bodyModule(rustTokens(consumer,true),r.recordIndex!(),r)};
}
test("computed intervals share the checked scalar graph and the declared numeric order",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-rate-"));
  try{
    for(const arch of ["arm64","x64"]){
      const input=arch==="arm64"?model:model.replace("Second, TwoSeconds","TwoSeconds, Second").replace("from_millis(1000)","from_millis(1050)");
      const {target,index,emit,file,out}=await setup(dir,arch,input);
      const ts=emit();
      expect(ts).toContain("Period_interval(rate).micros()");
      expect(ts).toContain("Period_interval(rate).millis()");
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const main=join(out,"main.ts"),cfg=join(out,"tsconfig.json");
      await Bun.write(main,`import {Period,Duration} from "@/timer/scalars";
import {micros,millis} from "./src/consumer";
console.log(Period.Second,micros(Period.Second),millis(Period.TwoSeconds),micros(Period.Day));
console.log(Duration.from_millis(9007199254740993n).millis());
try { Duration.from_millis(18446744073709551616n); } catch { console.log("range"); }
try { Duration.from_millis(18446744073709551615n).micros(); } catch { console.log("overflow"); }`);
      expect(auditProbe(dir,target,cfg).causes).toBe(0);
      const {causes,probe,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const result=Bun.spawnSync(cmd,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe((arch==="arm64"?"0 1000000n":"1 1050000n")+" 2000n 86400000000n\n9007199254740993n\nrange\noverflow\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},45000);

test("conversion providers require an exhaustive table and an infallible constructor for each literal",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-reject-rate-"));
  try{
    for(const input of [
      model.replace("Day=>Duration::from_millis(86400000),",""),
      model.replace("Day=>Duration::from_millis(86400000)","Hour=>Duration::from_millis(86400000)"),
      model.replace("value:millis","value:millis+1"),
      model.replace("from_millis(30000)","from_millis(18446744073709551616u64)"),
      model.replace("#[inline]","#[rewrite]"),
      model.replace("#[derive(Copy,Clone)]","#[derive(Clone)]"),
      model+"pub trait TryInto<T> {}",
      model.replace("pub use plan::Schedule;",""),
    ]){
      const {emit}=await setup(dir,"arm64",input);
      expect(emit).toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
});

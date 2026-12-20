import {expect,test} from "bun:test";
import {existsSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {translateTree,type TranslationResult} from "../src/main";
import {moduleIndex} from "../src/modules";
import {dispatchTable} from "../src/record-dispatch";
import {similarity} from "../src/similarity";
import {buildProbe} from "./native-audit";

const root=join(import.meta.dir,"..");

test("all three sibling updates agree under JIT and AOT, including every byte of the QTEE script",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-sibling-"));
  try{
    const entry=join(import.meta.dir,"records-dispatch-aot.ts");
    const script=readFileSync(join(root,"compiler/rustc_target/src/spec/targets/aarch64_unknown_qtee_linker_script.ld"));
    const {probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const run=Bun.spawnSync(cmd,{cwd:dir});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.equals(script)).toBeTrue();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

const library=`
macro_rules! instruments {
    ( $(($code:literal, $id:ident),)+ ) => {
        mod network { $(pub(crate) mod $id;)+ }
        fn locate(code: &str) -> Measurement {
            match code {
                $( $code => network::$id::observe(), )+
                _ => panic!(),
            }
        }
    }
}
instruments! {
    ("eastern-weather-station🍊", eastern_weather_station),
    ("western-weather-station🌦️", western_weather_station),
    ("coastal-weather-station", coastal_weather_station),
    ("weather-report", report),
}
pub struct Measurement {
    pub wind_velocity: u32,
    pub atmospheric_pressure: u32,
    pub temperature_celsius: u32,
    pub humidity_percent: u32,
    pub precipitation_today: u32,
    pub measured_at_sea_level: bool,
    pub include_in_monthly_archive: bool,
}
`;
const observe=`
use crate::Measurement;
pub(crate) fn observe() -> Measurement {
    Measurement {
        wind_velocity: 31,
        atmospheric_pressure: 1013,
        temperature_celsius: 22,
        humidity_percent: 42,
        precipitation_today: 21,
        measured_at_sea_level: true,
        include_in_monthly_archive: false,
    }
}`;
const report=`
use crate::Measurement;
pub(crate) fn observe() -> Measurement {
    let mut reading = super::eastern_weather_station::observe();
    let west = super::western_weather_station::observe();
    reading.humidity_percent = west.humidity_percent;
    reading.include_in_monthly_archive = true;
    reading
}`;

async function weather(src:string,run:(dir:string,out:string,rs:string)=>Promise<void>){
  const temp=mkdtempSync(join(tmpdir(),"rc2ts-weather-"));
  try{
    const dir=join(temp,"compiler"),out=join(temp,"out"),base=join(dir,"example/src"),net=join(base,"network");
    await Bun.write(join(dir,"example/Cargo.toml"),'[package]\nname="sensors"\nedition="2021"\n');
    await Bun.write(join(base,"lib.rs"),src);
    await Bun.write(join(net,"report.rs"),report);
    await Bun.write(join(net,"eastern_weather_station.rs"),observe);
    await Bun.write(join(net,"western_weather_station.rs"),observe.replace("percent: 42","percent: 95"));
    await Bun.write(join(net,"coastal_weather_station.rs"),observe);
    await run(dir,out,join(net,"report.rs"));
  }finally{rmSync(temp,{recursive:true,force:true});}
}

test("a local macro dispatch uses the real string keys, selected siblings and method names",async()=>{
  await weather(library,async(dir,out,rs)=>{
    const index=moduleIndex(dir,out),scope=index.resolver(rs,index.target(rs),()=>undefined,true).recordIndex!().scope;
    const table=dispatchTable(scope)!;
    expect(table.entries.size).toBe(2);
    expect(table.ts).toContain('export * as "western-weather-station🌦️" from "./western_weather_station";');
    expect(table.ts).not.toContain("coastal");
    expect(table.source).not.toContain("coastal");
    expect(similarity(table.source,table.ts)).toBeGreaterThanOrEqual(0.6);
    const results:TranslationResult[]=[];
    await translateTree(dir,out,undefined,undefined,x=>results.push(x));
    const translated=results.find(r=>r.file.endsWith("/report.rs"))!;
    if("error" in translated)throw translated.error;
    const target=translated.target;
    expect(readFileSync(target,"utf8")).toContain('$super["eastern-weather-station🍊"].observe()');
    expect(existsSync(join(out,"example/src/network/index.ts"))).toBeTrue();
    const api=await import(target);
    expect(api.observe().humidity_percent).toBe(95);
    expect(api.observe().include_in_monthly_archive).toBeTrue();
  });
});

test("dispatch tables reject duplicate keys, rewritten routes and a missing macro arm",async()=>{
  for(const invalid of [
    library.replace("western-weather-station🌦️","eastern-weather-station🍊"),
    library.replace("network::$id::observe()","network::report::observe()"),
    library.replace("$( $code => network::$id::observe(), )+",""),
  ]){
    await weather(invalid,async(dir,out,rs)=>{
      const index=moduleIndex(dir,out);
      const scope=index.resolver(rs,index.target(rs),()=>undefined,true).recordIndex!().scope;
      expect(dispatchTable(scope)).toBeUndefined();
    });
  }
});

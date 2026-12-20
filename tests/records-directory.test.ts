import {expect,test} from "bun:test";
import {existsSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {translateTree,type TranslationResult} from "../src/main";
import {buildProbe} from "./native-audit";

const inputs=[
  "temperature","humidity","wind_direction","wind_speed","visibility","dew_point",
  "air_pressure","solar_radiation","precipitation","evaporation","snowfall",
  "particulate_matter","ozone","nitrogen_dioxide","carbon_monoxide","cloud_cover"
];

async function station<T>(options:{index?:boolean;invalid?:boolean;small?:boolean},run:(
  root:string,directory:string,results:Map<string,TranslationResult>
)=>Promise<T>){
  const root=mkdtempSync(join(tmpdir(),"rc2ts-station-"));
  const src=join(root,"src"),out=join(root,"out");
  const file=(name:string)=>join(src,"weather/src",name+".rs");
  try{
    await Bun.write(join(src,"weather/Cargo.toml"),'[package]\nname="station"\nedition="2021"\n');
    await Bun.write(file("lib"),"pub mod climate;");
    if(options.index)await Bun.write(file("climate/index"),"pub const RAIN: u8 = 1;");
    const readings=options.small?[]:inputs;
    await Bun.write(file("climate/mod"),`
      mod presets;
      pub enum Season { Winter, Spring, Summer, Autumn }
      pub struct StationOptions {
        pub season: Season = Season::Summer,
        pub interval_seconds: u32 = 30,
        pub record_observations: bool = false,
        ${readings.map(id=>"pub measure_"+id+": bool = true, pub "+id+"_update_seconds: u32 = 60,").join("\n")}
      }
    `);
    const dir="climate/presets/";
    await Bun.write(file(dir+"mod"),"pub(crate) mod inland; pub(crate) mod highlands; pub(crate) mod manual;");
    await Bun.write(file(dir+"inland"),`
      use crate::climate::{Season, StationOptions};
      pub(crate) fn readings() -> StationOptions {
        StationOptions {
          season: Season::Autumn,
          interval_seconds: ${options.invalid?"missing()":"42"},
          record_observations: true,
          ${readings.slice(0,3).map(id=>"measure_"+id+": false,").join("\n")}
          ..
        }
      }
    `);
    await Bun.write(file(dir+"highlands"),`
      use crate::climate::{Season, StationOptions, presets};
      pub(crate) fn readings() -> StationOptions {
        StationOptions { season: Season::Winter, ..presets::inland::readings() }
      }
    `);
    await Bun.write(file(dir+"manual"),`
      use crate::climate::{Season, StationOptions, presets};
      pub(crate) fn settings() -> StationOptions {
        let mut presets = presets::inland::readings();
        presets.season = Season::Spring;
        presets.interval_seconds = 12;
        presets.record_observations = false;
        presets
      }
    `);
    const results=new Map<string,TranslationResult>();
    await translateTree(src,out,undefined,undefined,row=>results.set(row.file.split("/").at(-1)!,row));
    return await run(root,join(out,"weather/src/climate"),results);
  }finally{rmSync(root,{recursive:true,force:true});}
}

test("a grouped Rust import keeps sibling constructors together and preserves a shadowed module name",async()=>{
  await station({},async(root,dir,results)=>{
    for(const file of ["inland.rs","highlands.rs","manual.rs"]){
      const result=results.get(file)!;
      expect("score" in result,JSON.stringify(result)).toBeTrue();
      if("score" in result)expect(result.rawScore).toBeGreaterThanOrEqual(0.6);
    }
    const text=(name:string)=>readFileSync(join(dir,name+".ts"),"utf8");
    expect(text("presets/highlands")).toContain('import { Season, StationOptions, presets } from "..";');
    expect(text("presets/highlands")).toContain("presets.inland.readings()");
    expect(text("presets/manual")).toContain("presets as presets$");
    expect(text("index")).toContain("class StationOptions");
    expect(text("index")).toContain('import { readings as $presets$inland } from "./presets/inland";');
    const entry=join(dir,"run.ts"),config=join(root,"out/tsconfig.json");
    await Bun.write(entry,`
      import {readings} from "./presets/highlands";
      import {settings} from "./presets/manual";
      import {Season, presets} from ".";
      const cold=readings(),custom=settings(),original=presets.inland.readings();
      console.log("🌦️",cold.season===Season.Winter,cold.interval_seconds,cold.measure_humidity,
        custom.interval_seconds,custom.season===Season.Spring,original.season===Season.Autumn,original.interval_seconds);
    `);
    const {probe,causes,log}=buildProbe(root,entry,config);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,"--tsconfig-override="+config,entry],[probe]]){
      const result=Bun.spawnSync(cmd);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString()).toBe("🌦️ true 42 false 12 true true 42\n");
    }
    for(const input of ["index.ts","presets/inland.ts","presets/highlands.ts"]){
      const single=buildProbe(root,join(dir,input),config);
      expect(single.causes,single.log).toBe(0);
    }
  });
},60_000);

test("a real index.rs, incomplete leaf or undersized projection cannot supply the directory namespace",async()=>{
  for(const options of [{index:true},{invalid:true},{small:true}]){
    await station(options,async(_,dir,results)=>{
      const index=join(dir,"index.ts");
      if(existsSync(index))expect(readFileSync(index,"utf8")).not.toContain("export const presets");
      expect(existsSync(join(dir,"presets/highlands.ts"))).toBeFalse();
      if("index" in options)expect("score" in results.get("inland.rs")!).toBeTrue();
      if("invalid" in options)expect("error" in results.get("inland.rs")!).toBeTrue();
    });
  }
});

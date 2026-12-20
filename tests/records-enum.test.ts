import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {translateItems} from "../src/items";
import {moduleIndex} from "../src/modules";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {NativeLibKind as tags} from "../output/rustc_structures/src/native_lib_kind";
import {buildProbe} from "./native-audit";

const root=join(import.meta.dir,".."),path="rustc_structures/src/native_lib_kind";
const rust=readFileSync(join(root,"compiler",path+".rs"),"utf8");

test("named variants retain the declared order, docs, public methods and source similarity",()=>{
  const out=readFileSync(join(root,"output",path+".ts"),"utf8");
  expect(similarity(rust,out)).toBeGreaterThanOrEqual(.6);
  for(const line of rust.match(/^ *\/\/.*$/gm)??[])expect(out).toContain(line.trim());
  const entries:[string,number][]=Object.entries(tags);
  expect(entries).toEqual(["Static","Dylib","RawDylib","Framework","LinkArg",
    "WasmImportModule","Unspecified"].map((id,i)=>[id,i]));
  for(const method of rust.matchAll(/pub fn (\w+)\(&self\)/g))
    expect(out).toContain("public "+method[1]+"(): bool");
});

test("all 39 values preserve Some(false), the or-patterns and both matches under JIT and AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-enum-predicates-"));
  try{
    const entry=join(import.meta.dir,"records-enum-aot.ts");
    const {probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    const rows=["0 false true false",...Array<string>(26).fill("0 true true false")];
    for(const some of [false,true,true])rows.push("1 "+some+" false true","3 "+some+" false false","2 "+some+" false true");
    rows.push("4 false false false","5 false false false","6 false false true");
    for(const cmd of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(cmd,{cwd:dir});
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString()).toBe(rows.join("\n")+"\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

const reading=`
pub enum Reading {
    Local { confirmed: bool, limit: Option<bool> },
    Remote { confirmed: bool, limit: Option<bool> },
    Unknown,
}
// 驗證儀表 📡
impl Reading {
    pub fn needs_attention(&self) -> bool {
        match self {
            Self::Local { confirmed, limit: cap }
            | Reading::Remote { limit: cap, confirmed } => *confirmed && !cap.is_none(),
            Self::Unknown => false,
        }
    }
    pub fn usable(self) -> bool {
        !matches!(self, Reading::Unknown)
    }
}`;

test("the receiver uses real field bindings and verifies the whole pattern",()=>{
  const emit=(src:string)=>translateItems(src,"@rc2ts/compat");
  const out=emit(reading);
  expect(out).toContain("// 驗證儀表 📡");
  expect(out).toContain("const { confirmed, limit: cap } = self;");
  expect(out).toContain("return confirmed && !(cap === None)");
  expect(out).toContain("return !this.matches(Reading.Unknown)");
  const plain=reading.replace("Self::Unknown =>","_ =>").replace("!cap.is_none()","(cap.is_some() || false)");
  expect(emit(plain)).toContain("default: return false;");
  expect(emit(plain)).toContain("(cap !== None || false)");
  for(const [from,to] of [
    ["limit: cap, confirmed","limit: other, confirmed"],["limit: cap, confirmed","limit: cap"],
    ["limit: cap, confirmed","limit: cap, confirmed, confirmed"],["limit: cap, confirmed","limit: cap, .., confirmed"],
    ["Remote { confirmed: bool","Remote { confirmed: Option<bool>"],["*confirmed","confirmed"],
    ["Self::Local","Another::Local"],["Self::Unknown => false,",""],
    ["Self::Unknown =>","Self::Unknown | Self::Unknown =>"],["cap.is_none()","cap.is_some(4)"],
    ["cap.is_none()","cap.unwrap()"],["!matches!","!not_matches!"],["self, Reading::Unknown","self, Self::Remote"],
    ["fn usable","fn value"],["fn usable","fn needs_attention"],["pub fn usable","#[other] pub fn usable"],
    ["!matches!(self, Reading::Unknown)","matches!(self, Reading::Local { limit, .. })"],
    ["pub fn usable(self)","pub fn usable(&mut self)"],["fn usable(self)","fn usable(self, extra: bool)"]
  ]){
    expect(reading).toContain(from);
    expect(()=>emit(reading.replace(from,to))).toThrow();
  }
});

test("the module index distinguishes enum tags from instances in renamed type imports",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-enum-import-"));
  try{
    const out=join(dir,"out"),src=join(dir,"compiler"),base=join(src,"weather/src");
    const defs=join(base,"details.rs"),record=join(base,"state.rs"),usage=join(base,"usage.rs");
    await Bun.write(join(src,"weather/Cargo.toml"),'[package]\nname="weather"\nedition="2021"\n');
    await Bun.write(join(base,"lib.rs"),"pub mod details; pub mod state; pub mod usage;");
    const declaration=rust.slice(rust.indexOf("#[derive(Copy")).replaceAll("NativeLibKind","ForecastModel")
      .replaceAll("as_needed","distance_maybe").replaceAll("is_dllimport","provides_airflow");
    await Bun.write(defs,declaration);
    const caller=`use crate::details::ForecastModel as Model;
pub struct ClimateDatabase {
    pub previous_model: Model,
    pub primary_model: Model,
    pub next_model: Model,
}`;
    await Bun.write(record,caller);
    const functionCall=`use crate::details::ForecastModel;
pub fn has_observed_a_relevant_forecast(model: ForecastModel) -> bool {
    model.has_modifiers() || model.provides_airflow()
}`;
    await Bun.write(usage,functionCall);
    const index=moduleIndex(src,out);
    const source=translate(declaration,index.target(defs),index.resolver(defs,index.target(defs),()=>undefined,true));
    expect(similarity(declaration,source)).toBeGreaterThanOrEqual(.6);
    expect(source).toContain("provides_airflow()");
    const ts=translate(caller,index.target(record),index.resolver(record,index.target(record),f=>f===defs?source:undefined,true));
    expect(ts).toContain('import type { ForecastModelValue as Model } from "./details";');
    expect(ts).toContain("primary_model: Model,");
    expect(similarity(caller,ts)).toBeGreaterThanOrEqual(.6);
    const fn=(text:string)=>translate(text,index.target(usage),
      index.resolver(usage,index.target(usage),f=>f===defs?source:undefined,true));
    const calls=fn(functionCall);
    expect(similarity(functionCall,calls)).toBeGreaterThanOrEqual(.6);
    expect(calls).toContain("return model.has_modifiers() || model.provides_airflow();");
    expect(()=>fn(functionCall.replace("has_modifiers()","inaccessible()"))).toThrow();
    expect(()=>fn(functionCall.replace("has_modifiers()","has_modifiers(true)"))).toThrow();
    expect(()=>fn(functionCall.replace("has_modifiers()","has_modifiers"))).toThrow();
    const broken=index.resolver(record,index.target(record),()=>source.replace("export class","class"),true);
    expect(()=>translate(caller,index.target(record),broken)).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
});

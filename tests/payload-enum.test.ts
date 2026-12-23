import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {translateTree} from "../src/main";
import {moduleIndex} from "../src/modules";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";

const declarations=`pub enum SpanLookup<'text, T> {
    Missing,
    Found(T),
    Replacement(&'text str, T),
    Compared { previous: T, current: T },
}
pub fn lookup_unavailable<'a, T>() -> SpanLookup<'a, T> {
    SpanLookup::Missing
}
pub fn lookup_exact<'a, T>(item: T) -> SpanLookup<'a, T> {
    SpanLookup::Found(item)
}
pub fn lookup_replacement<'a, T>(source: &'a str, replacement: T) -> SpanLookup<'a, T> {
    SpanLookup::Replacement(source, replacement)
}
pub fn lookup_changed<'a, T>(previous: T, current: T) -> SpanLookup<'a, T> {
    SpanLookup::Compared { previous, current }
}

pub enum SourceLocation {
    Missing,
    Offset(usize),
    Interval(usize, usize),
    Expansion { parent: usize, depth: usize },
}
pub fn unknown_location() -> SourceLocation {
    SourceLocation::Missing
}
pub fn point_location(position: usize) -> SourceLocation {
    SourceLocation::Offset(position)
}
pub fn interval_location(start: usize, end: usize) -> SourceLocation {
    SourceLocation::Interval(start, end)
}
pub fn expansion_location(parent: usize, depth: usize) -> SourceLocation {
    SourceLocation::Expansion { parent, depth }
}`;
const consumer=`use data::SpanLookup as Lookup;
use data::SourceLocation;

pub struct SourceMapUpdate<'request> {
    pub suggestion: Lookup<'request, usize>,
    pub location: SourceLocation,
}

pub fn take_lookup(update: Lookup<'static, usize>) -> Lookup<'static, usize> {
    update
}

pub fn confirm_replacement(input: &'static str, index: usize) -> Lookup<'static, usize> {
    Lookup::Replacement(input, index)
}

pub fn locate_interval(first: usize, last: usize) -> SourceLocation {
    SourceLocation::Interval(first, last)
}`;

test("generic enum constructors retain their payloads and lifetime arguments across a renamed import",async()=>{
  const tmp=mkdtempSync(join(tmpdir(),"rc2ts-enum-"));
  const src=join(tmp,"source"),out=join(tmp,"output");
  const lib=join(src,"lib/src/lib.rs"),app=join(src,"app/src/lib.rs");
  try{
    await Bun.write(join(src,"lib/Cargo.toml"),'[package]\nname="data"\nedition="2024"');
    await Bun.write(join(src,"app/Cargo.toml"),'[package]\nname="app"\nedition="2024"\n[dependencies]\ndata={path="../lib"}');
    await Bun.write(lib,declarations);
    await Bun.write(app,consumer);
    expect(await translateTree(src,out)).toEqual({written:2,errors:[]});
    const m=moduleIndex(src,out),provider=m.target(lib),caller=m.target(app);
    const ts=readFileSync(provider,"utf8"),body=readFileSync(caller,"utf8");
    expect(similarity(declarations,ts)).toBeGreaterThanOrEqual(0.6);
    expect(similarity(consumer,body)).toBeGreaterThanOrEqual(0.6);
    expect(ts).toContain("Replacement: <$text, T>(...v: [str<$text>, T])");
    expect(ts).toContain("return SpanLookup.Compared({ previous, current });");
    expect(body).toContain('import { SpanLookup as Lookup, SourceLocation } from "data";');
    expect(body).toContain("suggestion: Lookup<$request, usize>");
    expect(body).toContain("return Lookup.Replacement(input, index);");

    const entry=join(out,"test.ts"),config=join(out,"tsconfig.json");
    await Bun.write(entry,`import {confirm_replacement,locate_interval,take_lookup} from "./app/src/lib";
import {lookup_changed,lookup_unavailable,lookup_exact,lookup_replacement,expansion_location} from "./lib/src/lib";
console.log(JSON.stringify([take_lookup(confirm_replacement("🦀", 3)),locate_interval(4, 8),expansion_location(1,2),lookup_replacement("😃", 21),lookup_changed(4,5),lookup_unavailable(),lookup_exact(9)]))`);
    for(const file of [provider,caller])expect(auditProbe(tmp,file,config).causes).toBe(0);
    const {probe,causes}=buildProbe(tmp,entry,config);
    expect(causes).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout.toString())).toEqual([
        {v2:["🦀",3]},{v2:[4,8]},{v3:{parent:1,depth:2}},{v2:["😃",21]},
        {v3:{previous:4,current:5}},0,{v1:9},
      ]);
    }

    const render=(rs:string,source=ts)=>translate(rs,caller,m.resolver(app,caller,f=>f===lib?source:undefined,true));
    expect(()=>render(consumer.replace("Replacement(input, index)","Replacement(input)"))).toThrow("引數數量不符");
    expect(()=>render(consumer.replace("Interval(first, last)","Interval(first, last, first)"))).toThrow("引數數量不符");
    expect(()=>render(consumer.replace("Lookup<'request, usize>","Lookup<'request, usize, bool>"))).toThrow("泛型參數數量不符");
    expect(()=>render(consumer,ts.replace("export type SpanLookup","type SpanLookup"))).toThrow("無法確認泛型列舉");
  }finally{rmSync(tmp,{recursive:true,force:true});}
},30000);

test("generic enum calls validate payload identity, argument order, record fields and lifetime scope",()=>{
  const bad=(from:string,to:string)=>()=>translate(declarations.replace(from,to));
  expect(bad("Replacement(source, replacement)","Replacement(replacement, source)")).toThrow("參數型別不符");
  expect(bad("Replacement(source, replacement)","Replacement(source)")).toThrow("引數數量不符");
  expect(bad("Compared { previous, current }","Compared { previous }")).toThrow("missing field");
  expect(bad("Found(item)","Unknown(item)")).toThrow("未知列舉變體");
  expect(bad("Replacement(&'text","Replacement(&'other")).toThrow("未宣告的生命週期");
  expect(bad("SpanLookup<'text, T>","SpanLookup<'text, T, U>")).toThrow("未保留型別參數");
  expect(bad("Interval(usize, usize)","Interval(usize, MissingType)")).toThrow("無法解析型別");
  expect(bad("SourceLocation::Missing","SourceLocation::Missing()")).toThrow("非元組變體");
  expect(bad("lookup_unavailable<'a, T>()","lookup_unavailable<'a, T>(SpanLookup: T)")).toThrow("遮蔽");
});

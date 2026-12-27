import {expect,test} from "bun:test";
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {moduleIndex} from "../src/modules";
import {translate} from "../src/translate";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {FromStr,debug} from "../src/host-numbers";
import {buildProbe} from "./native-audit";

test("unsigned parsing stops at the first invalid digit or overflow",()=>{
  for(const bits of [8,16,32] as const){
    const max=2**bits-1;
    expect(FromStr(parse=>parse("+"+max,bits))).toEqual({ok:true,value:max});
    for(const [s,kind] of [["","Empty"],["+","InvalidDigit"],["７","InvalidDigit"],
      ["1\n","InvalidDigit"],["🍏","InvalidDigit"],[String(max+1)+"x","PosOverflow"]] as const){
      const r=FromStr(parse=>parse(s,bits));
      expect("error" in r&&r.error.kind()).toBe(kind);
    }
  }
  expect(()=>FromStr(()=>{throw Error("outside");})).toThrow("outside");
});

test("Debug string payload preserves emoji and escapes control and combining characters",()=>{
  enum Color {Red,Blue}
  expect(debug(Color,Color.Blue)).toBe("Blue");
  expect(debug({Unit:0,Other:1},{tag:0,v0:undefined})).toBe("Unit");
  expect(debug({X:0,Other:1},{tag:1,v0:"🦀\"\n\t\0\b\u0301\u200d"}))
    .toBe(String.raw`Other("🦀\"\n\t\0\u{8}\u{301}\u{200d}")`);
});

test.skipIf(!existsSync("../rust/library/core/src/str/traits.rs"))("a renamed record infers parse widths and preserves field evaluation order",()=>{
  const root=mkdtempSync(join(tmpdir(),"rc2ts-decimal-")),file=join(root,"lib.rs"),out=join(root,"out");
  const sample=`use std::num::ParseIntError;
use std::str::FromStr;
pub struct Pair { pub left: u32, pub right: u8 }
impl FromStr for Pair {
    type Err = ParseIntError;
    fn from_str(input: &str) -> Result<Self, ParseIntError> {
        if let Some((a,b)) = input.split_once('🦀') {
            Ok(Self { right: b.parse()?, left: a.parse()? })
        } else {
            Ok(Self { left: input.parse()?, right: 0 })
        }
    }
}`;
  function render(rs:string){
    writeFileSync(file,rs);
    const index=moduleIndex(root,out,hostCfg(),new Map(),"../rust/library",[],new Map(),new Map(),new Map(),{roots:["lib.rs"]}),dest=index.target(file);
    return translate(rs,dest,index.resolver(file,dest,()=>undefined,true));
  }
  try{
    const ts=render(sample);
    expect(ts).toContain("FromStr(parse =>");
    expect(ts).toContain('split_once(input, "🦀")');
    expect(ts).toContain("parse(a, 32)");
    expect(ts.indexOf("parse(b, 8)")).toBeGreaterThanOrEqual(0);
    expect(ts.indexOf("parse(b, 8)")).toBeLessThan(ts.indexOf("parse(a, 32)"));
    expect(()=>render(sample.replace("right: 0","right: 256"))).toThrow();
    expect(()=>render(sample.replace("b.parse()?","b.parse()"))).toThrow();
  }finally{rmSync(root,{recursive:true,force:true});}
},60000);

test("complete numeric module and its target callers agree on JIT and Native AOT",()=>{
  const root=resolve(import.meta.dir,".."),name="rustc_target/src/spec/base/apple/mod";
  const rs=readFileSync(join(root,"compiler",name+".rs"),"utf8");
  const ts=readFileSync(join(root,"output",name+".ts"),"utf8");
  expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.60);
  const parts=["10",".","12",".","5"];
  const expected=[
    "10.0 10.0.0","10.12 10.12.0","10.12.6 10.12.6","9999.99.99 9999.99.99",
    "0.0 0.0.0","1.2 1.2.0","65535.255.255 65535.255.255","1.2.3 1.2.3",
    ...Array(4).fill("Empty"),...Array(7).fill("InvalidDigit"),...Array(4).fill("PosOverflow"),
    ...Array.from({length:6},(_,i)=>parts.slice(0,i+1).map(v=>"["+v+"]").join("")+" true"),
    "10.12.5 10.12","MACOSX_DEPLOYMENT_TARGET 10.12.0","IPHONEOS_DEPLOYMENT_TARGET 10.0.0",
    "WATCHOS_DEPLOYMENT_TARGET 5.0.0","TVOS_DEPLOYMENT_TARGET 10.0.0","XROS_DEPLOYMENT_TARGET 1.0.0",
    "11.0.0","10.12.0","14.0.0","14.0.0","14.0.0","13.1.0","14.0.0","7.0.0","5.0.0","26.0.0",
    "arm64-apple-ios-simulator","unreachable","unreachable",
  ];
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-number-"));
  try{
    const entry=join(import.meta.dir,"numeric-records-aot.ts");
    const {probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const args of [[process.execPath,entry],[probe]]){
      const run=Bun.spawnSync(args,{cwd:root});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString()).toBe(expected.join("\n")+"\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("the fallback reports the actual discriminant and escaped payload",async()=>{
  const {OSVersion}=await import("../output/rustc_target/src/spec/base/apple/mod");
  const {Os}=await import("../output/rustc_target/src/spec/index");
  const prefix="tried to get deployment target for non-Apple platform: ";
  expect(()=>OSVersion.os_minimum_deployment_target(Os.Linux)).toThrow(prefix+"Linux");
  expect(()=>OSVersion.os_minimum_deployment_target(Os.Other("系統🦀\0\x1b"))).toThrow(
    prefix+String.raw`Other("系統🦀\0\u{1b}")`);
});

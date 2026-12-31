import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {collectionLibrary} from "./hash-package";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {bodyModule} from "../src/body-emitter";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";

const fmt=`use crate::model::Key;
use std::fmt;
impl fmt::Debug for Key {
    fn fmt(&self,f:&mut fmt::Formatter<'_>)->fmt::Result {
        fmt::Debug::fmt(&self.code,f)
    }
}`;
const source=`use rustc_span::bug as report;
use crate::model::Key as Label;
pub struct Selection {
    pub minimum: u32,
    pub maximum: u32,
    pub strict: bool,
    pub fallback: u32,
}
pub fn contains(bounds: &Selection, item: &Label) -> bool {
    bounds.minimum <= item.code && item.code <= bounds.maximum
}
pub fn choose(previous: &Label, next: &Label, bounds: &Selection) -> u32 {
    if !contains(bounds, next) {
        if !contains(bounds, previous) {
            return bounds.fallback;
        }
        return previous.code;
    }
    if !contains(bounds, previous) {
        return next.code;
    }
    if previous.code == next.code && bounds.strict {
        /*🦀*/ report!("🦀 repeated {previous:?} then {next:?} (was {previous:?})");
    }
    if previous.code > next.code {
        return previous.code;
    }
    next.code
}
`;
async function fixture(dir:string,arch="arm64",implementation=fmt,client=source,model="pub struct Key { pub code: u32 }"){
  const root=join(dir,"workspace"),out=join(dir,arch);
  const lib=await collectionLibrary(dir,`
pub mod fmt { pub use core::fmt::{Debug,Display,Formatter,Result,Arguments}; }
pub mod panic {pub use core::panic::location::Location; pub fn panic_any<M>(msg:M)->!{loop{}}}
`);
  const core=join(lib,"core/src/lib.rs");
  await Bun.write(core,await Bun.file(core).text()+`
pub mod panic {pub mod location {pub struct Location<'a>{}}}
pub mod fmt {
    pub type Result = core::result::Result<(), Error>;
    pub struct Error;
    pub struct Formatter<'a>{}
    pub struct Arguments<'a>{}
    pub trait Debug { fn fmt(&self, f: &mut Formatter<'_>)->Result; }
    pub trait Display { fn fmt(&self, f: &mut Formatter<'_>)->Result; }
}
`);
  const rust=(name:string,file:string)=>join(root,name,"src",file+".rs");
  async function pack(name:string,src:string,dep?:string){
    await Bun.write(join(root,name,"Cargo.toml"),'[package]\nname="'+name+'"\nedition="2024"\n'+
      (dep?'[dependencies]\n'+dep+'={path="../'+dep+'"}\n':""));
    await Bun.write(rust(name,"lib"),src);
  }
  await pack("rustc_data_structures","mod atomic_ref; pub use atomic_ref::AtomicRef;");
  await pack("rustc_span","mod span_encoding; pub use span_encoding::Span; pub mod macros; pub use macros::{bug, span_bug};","rustc_data_structures");
  await pack("sample","pub mod model; pub mod consumer; mod printing;","rustc_span");
  const read=async(name:string,file:string)=>{
    const text=await Bun.file(join(import.meta.dir,"..","compiler",name,"src",file+".rs")).text();
    await Bun.write(rust(name,file),text);
    return text;
  };
  const provider=rust("rustc_span","macros"),file=rust("sample","consumer");
  const macros=await read("rustc_span","macros");
  await read("rustc_span","span_encoding");
  await read("rustc_data_structures","atomic_ref");
  await Bun.write(rust("sample","model"),model);
  await Bun.write(rust("sample","printing"),implementation);
  await Bun.write(file,client);
  const index=moduleIndex(root,out,hostCfg(arch,"linux"),new Map(),lib);
  const spec=index.target(provider),target=index.target(file);
  const code=translate(macros,spec,index.resolver(provider,spec,()=>undefined,true));
  const render=(module=code)=>{
    const r=index.resolver(file,target,dep=>dep===provider?module:undefined,true);
    return bodyModule(rustTokens(client,true),r.recordIndex!(),r,client);
  };
  return {index,out,file,provider,spec,target,code,macros,render};
}

const probe=`import {choose} from "./sample/src/consumer";
import {EMIT_BUG_DIAGNOSTIC,ExplicitBug} from "rustc_span/macros";
import {AtomicRef} from "@rc2ts/bug";
import type {fmt} from "@rc2ts/compat";
const calls:string[]=[];
const failure=Error("failed after the prefix");
class Label {
    fail=false;
    constructor(public code:number,public name:string){}
    fmt(f:fmt.Formatter):fmt.Result{
        calls.push(this.name);
        const first=f.write_str(String(this.code));
        if(!first.ok)return first;
        return this.fail?{ok:false,error:failure}:first;
    }
}
const a=new Label(2,"a"),b=new Label(2,"b");
const strict={minimum:1,maximum:5,strict:true,fallback:0};
console.log(choose(a,b,{...strict,strict:false}),choose(a,b,{...strict,minimum:7}));
function run(){
    try{choose(a,b,strict);}catch(e){console.log(e instanceof ExplicitBug?"explicit":e===failure?"failed":String(e));}
    console.log(calls.join("")||"skipped");
    calls.length=0;
}
let handled=true;
const initial=EMIT_BUG_DIAGNOSTIC.swap(AtomicRef.callback((s,args,site)=>{
    if(handled){
        console.log(s===null,site.file(),site.line(),site.column());
        return true;
    }
    console.log(args());
    return false;
}));
run();
handled=false;
run();
EMIT_BUG_DIAGNOSTIC.swap(initial);
a.fail=true;
run();
a.fail=false;
run();
`;
const message="🦀 repeated 2 then 2 (was 2)";
const positioned=source.replace("use rustc_span::bug as report;",
    "use rustc_span::{bug as report, span_bug as point, Span as Site};")
  .replace("choose(previous:","choose(at: Site, previous:")
  .replace("return bounds.fallback;","report!();")
  .replace('report!("🦀 repeated {previous:?} then {next:?} (was {previous:?})");',
    'point!(at, "🦀 repeated {0:?} then {next:?} (was {0:?}) = {1}", previous, next.code,);')
  .replaceAll("\n","\r\n");
test("aliased bug and span_bug keep the actual span, zero-argument message and Unicode call sites",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-diagnostic-site-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {index,out,file,provider,spec,target,code,render}=await fixture(dir,arch,fmt,positioned);
      const ts=render();
      expect(similarity(positioned,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("bug: report, span_bug: point");
      expect(ts).toContain("[debug_argument(previous), next.code, debug_argument(next)]");
      await Bun.write(target,ts);
      await Bun.write(spec,code);
      await index.writePaths(new Map([[provider,code],[file,ts]]));
      const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
      await Bun.write(main,probe.slice(0,probe.indexOf("console.log(choose")).replace("{AtomicRef}","{AtomicRef, Span}")+`
const at=new Span(0x8180000000000033n);
const initial=EMIT_BUG_DIAGNOSTIC.swap(AtomicRef.callback((s,args,site)=>{
    console.log(s===at,s===null,site.file(),site.line(),site.column(),calls.length);
    console.log(args());
    return true;
}));
function check(minimum:number){
    strict.minimum=minimum;
    try{choose(at,a,b,strict);}catch(e){if(!(e instanceof ExplicitBug))throw e;}
}
check(7);
check(1);
console.log(calls.join(""));
EMIT_BUG_DIAGNOSTIC.swap(initial);
`);
      const audit=auditProbe(dir,target,cfg);
      expect(audit.causes,audit.log).toBe(0);
      const build=buildProbe(dir,main,cfg);
      expect(build.causes,build.log).toBe(0);
      for(const cmd of [[process.execPath,main],[build.probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString().trimEnd().split("\n")).toEqual([
          "false true sample/src/consumer.rs 15 13 0","impossible case reached",
          "true false sample/src/consumer.rs 23 15 0",message+" = 2","aba",
        ]);
      }
    }
    for(const [before,after] of [
      ["point!(at,", "point!(at.bits,"],["point!(at,","point!(previous,"],
      ["point!(at,", "point!(&at,"],["point!(at,", "point!("],
      ["report!();","point!(at);"],["report!();","report!(); report!();"],
      [" = {1}"," = {2}"],[" = {1}",""],["previous, next.code,","previous, , next.code,"],
    ]){
      expect(positioned).toContain(before);
      const bad=await fixture(dir,"arm64",fmt,positioned.replace(before,after));
      expect(bad.render,after).toThrow(SyntaxError);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("a borrowed external Debug argument is captured once and rendered only by the diagnostic hook",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-diagnostic-fmt-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {index,out,file,provider,spec,target,code,macros,render}=await fixture(dir,arch);
      const ts=render();
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(similarity(macros,code)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("[debug_argument(previous), debug_argument(next)]");
      await Bun.write(target,ts);
      await Bun.write(spec,code);
      await index.writePaths(new Map([[provider,code],[file,ts]]));
      const input=await Bun.file(join(out,"sample/src/@consumer.d.ts")).text();
      expect(input).toContain('fmt(f: import("@rc2ts/compat").fmt.Formatter): import("@rc2ts/compat").fmt.Result;');
      const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
      await Bun.write(main,probe);
      for(const entry of [spec,target]){
        const audit=auditProbe(dir,entry,cfg);
        expect(audit.causes,audit.log).toBe(0);
      }
      const build=buildProbe(dir,main,cfg);
      expect(build.causes,build.log).toBe(0);
      for(const cmd of [[process.execPath,main],[build.probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString().trimEnd().split("\n")).toEqual([
          "2 0","true sample/src/consumer.rs 23 15","explicit","skipped",
          message,message,"abaaba","failed","a",message,"aba",
        ]);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("a same-named type, local trait or competing formatter cannot provide the Debug contract",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-diagnostic-reject-"));
  try{
    const {render,code}=await fixture(dir);
    expect(()=>render(code.replace("return false;","return true;"))).toThrow(SyntaxError);
    const renamed=await fixture(dir,"arm64",fmt,source.replaceAll("previous","debug_argument"));
    expect(renamed.render()).toContain("debug_argument($debug_argument)");
    for(const invalid of [
      "",
      fmt.replace("use crate::model::Key;","struct Key {code:u32}"),
      fmt.replace("fmt::Debug for","Debug for")+"trait Debug {}",
      fmt.replace("&mut fmt::Formatter","&fmt::Formatter"),
      fmt.replace("&self","self"),
      fmt.replace("->fmt::Result","->u32"),
      fmt.replace("fn fmt(","fn format("),
      fmt.replace("impl fmt::Debug","impl fmt::Display"),
      fmt+"impl Key { pub fn fmt(&self)->u32{self.code} }",
      fmt+"impl fmt::Display for Key {fn fmt(&self,f:&mut fmt::Formatter<'_>)->fmt::Result{self.code.fmt(f)}}",
      fmt+"impl fmt::Debug for Key {fn fmt(&self,f:&mut fmt::Formatter<'_>)->fmt::Result{self.code.fmt(f)}}",
    ]){
      const bad=await fixture(dir,"arm64",invalid);
      expect(bad.render,invalid).toThrow(SyntaxError);
    }
    for(const client of [
      source.replace("{next:?}","{next}"),
      source.replace("{previous:?}","{previous:#?}"),
      source.replace("{previous:?}","{missing:?}"),
    ]){
      const bad=await fixture(dir,"arm64",fmt,client);
      expect(bad.render,client).toThrow(SyntaxError);
    }
    const collision=await fixture(dir,"arm64",fmt,source,"pub struct Key { pub code:u32, pub fmt:u32 }");
    expect(collision.render).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

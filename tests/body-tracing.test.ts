import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {onSpan,onSpanTransition,span} from "../src/host-spans";
import {passSources} from "./pass-sources";
import {auditProbe,buildProbe} from "./native-audit";

type Change={macro?:(s:string)=>string;proc?:boolean;unresolved?:boolean;implementation?:string};
async function setup(dir:string,source:string,arch="arm64",change:Change={}){
  const pkg=await passSources(dir);
  const path=join(pkg[0],"src/macros.rs"),trace=await Bun.file(path).text();
  const macros=trace+trace.replaceAll("trace","debug").replaceAll("TRACE","DEBUG");
  await Bun.write(path,change.macro?.(macros)??macros);
  if(change.proc===false)await Bun.write(join(pkg[2],"src/lib.rs"),
    "#[proc_macro] pub fn instrument(item:TokenStream)->TokenStream{item}");
  const root=join(dir,"app"),out=join(dir,"out",arch);
  const sys=change.implementation===undefined?undefined:join(dir,"library");
  const file=join(root,sys?"src/consumer.rs":"src/lib.rs");
  await Bun.write(join(root,"Cargo.toml"),'[package]\nname="app"\nversion="0.1.0"\nedition="2021"\n[dependencies]\ntracing="0.1"\n');
  if(sys){
    for(const name of ["core","std"])await Bun.write(join(sys,name,"Cargo.toml"),
      '[package]\nname="'+name+'"\nversion="1.0.0"\nedition="2021"\n'+
      (name==="std"?'[dependencies]\ncore={path="../core"}\n':""));
    await Bun.write(join(sys,"std/src/lib.rs"),"pub use core::fmt;");
    await Bun.write(join(sys,"core/src/lib.rs"),"pub mod fmt;");
    await Bun.write(join(sys,"core/src/fmt.rs"),`
pub struct Formatter<'f>(&'f mut u32);
pub type Result=();
pub trait Debug{fn fmt(&self,f:&mut Formatter<'_>)->Result;}
pub trait Display{fn fmt(&self,f:&mut Formatter<'_>)->Result;}
`);
    await Bun.write(join(root,"src/lib.rs"),"pub mod model; mod printing; pub mod consumer;");
    await Bun.write(join(root,"src/model.rs"),"pub struct Id {pub n:u32}");
    await Bun.write(join(root,"src/printing.rs"),change.implementation!);
  }
  await Bun.write(file,source);
  const index=moduleIndex(root,out,hostCfg(arch,"linux"),new Map(),sys,change.unresolved?[]:pkg);
  const r=index.resolver(file,index.target(file),()=>undefined,true);
  return {index,file,out,emit:()=>bodyModule(rustTokens(source,true),r.recordIndex!(),r)};
}
const input=`use tracing::{debug as log,trace,instrument as track};
pub struct Counter { pub n:u32 }
impl Counter {
    fn tick(&mut self)->u32 { self.n+=1;self.n }
    #[track(skip(self),level="trace",ret)]
    pub fn run(&mut self,n:u32)->u32 {
        log!(seen=?self.tick(),?n,"counter {} -- {n:?}",self.tick());
        trace!(?self.n, "after");
        if n==0 {return 7;}
        self.n
    }
}
#[tracing::instrument(skip_all)]
pub fn check(value:bool) {assert!(value);}
#[tracing::instrument(level="debug",ret)]
pub fn next(value:u32)->u32 {assert!(value>0);value+1}
`;
const runner=`import {Counter,next,check} from "./src/lib";
import {onTrace,onSpan,onSpanTransition} from "@rc2ts/flow";
const c=new Counter({n:0});
console.log(c.run(2),c.n);
const a=onTrace(event=>{
    console.log(event.fields?.level,event.pattern,JSON.stringify(event.value));
    if(event.argNames)console.log(JSON.stringify(event.argNames));
    if(event.records)for(const f of event.records)console.log(f.name,f.style,f.value);
});
const b=onSpan(e=>console.log(e.meta?.level,e.name,e.field,e.value));
const d=onSpanTransition((name,phase,meta)=>console.log(meta?.target,name,phase));
console.log(c.run(0),c.n);
console.log(next(1));
try{next(0);}catch{console.log("next failed")}
try{check(false);}catch{console.log("check failed")}
a();
b();
d();
console.log(c.run(1),c.n);
`;
const expected=`0 0
trace run n 0
app run enter
debug counter {} -- {n:?} [1,0]
["","n"]
seen debug 2
n debug 0
trace after null
self.n debug 2
trace run return 7
app run exit
7 2
debug next value 1
app next enter
debug next return 2
app next exit
2
debug next value 0
app next enter
app next exit
next failed
app check enter
app check exit
check failed
2 2
`;
test("resolved events remain lazy and ordered, and every instrument exits on return or unwind",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-tracing-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {index,file,out,emit}=await setup(dir,input,arch);
      const code=emit();
      expect(code).toContain('trace as $trace');
      expect(code).toContain('?.([this.tick(), n]');
      expect(code).toContain('name: "self.n", style: "debug"');
      expect(code).toContain('finally');
      await Bun.write(index.target(file),code);
      await index.writePaths(new Map([[file,code]]));
      const main=join(out,"main.ts"),cfg=join(out,"tsconfig.json");
      await Bun.write(main,runner);
      expect(auditProbe(dir,index.target(file),cfg).causes).toBe(0);
      const {causes,log,probe}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const command of [[process.execPath,main],[probe]]){
        const run=Bun.spawnSync(command,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe(expected);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);
test("the attribute and event macro must come from the declared providers and preserve their expansion",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-tracing-resolve-"));
  try{
    for(const options of [
      {unresolved:true},{proc:false},
      {macro:(s:string)=>s.replaceAll("DEBUG","TRACE")},
      {macro:(s:string)=>s.replaceAll("module_path!()","\"other\"")},
      {macro:(s:string)=>s.replaceAll("$crate::event!","test::event!")},
      {macro:(s:string)=>s.replaceAll("DEBUG, $($t)*","DEBUG, \"ignored\"")},
    ]){
      const source=input.replace('log!(seen=?self.tick(),?n,"counter {} -- {n:?}",self.tick());','log!("test");');
      expect((await setup(dir,source,"arm64",options)).emit).toThrow(SyntaxError);
    }
    const wrong=`macro_rules! debug {($v:expr)=>{assert!($v)}}
pub fn f(){debug!(true);}`;
    expect((await setup(dir,wrong)).emit).toThrow(SyntaxError);
    const shadow=`use tracing::trace as report;
pub fn f(x:u32) { tracing::trace!(?x); }`;
    expect((await setup(dir,shadow)).emit).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test("reject unchecked control options, invalid captures and argument type mismatches",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-tracing-check-"));
  try{
    for(const a of ["skip(absent)","skip(x,x)","skip(x),skip_all","ret,ret","level=\"bad\"",
      "skip_all,skip_all","fields(x=?side_effect())","ret(Display)","name=\"x\"","parent:None"]){
      const source="#[tracing::instrument("+a+")] pub fn f(x:u32)->u32{x}";
      expect((await setup(dir,source)).emit,a).toThrow(SyntaxError);
    }
    for(const arg of ['target:"other", "message"','parent:None, "msg"','?missing','"missing {}"','"wrong {unused:?}"',
      '"{}",x,x','"{}","x",x','"{:p}",x','?x,?x','%x, "{}", x, 0','message=?x,"msg"','"bad {x"','x=?_',
      '"{}", (x,x)','"{}", name=x','?x, "{}", x, "extra"']){
      expect((await setup(dir,"pub fn f(x:u32){tracing::debug!("+arg+");}")).emit,arg).toThrow(SyntaxError);
    }
    const source=`pub fn display(x:u32){
      tracing::trace!(result=%x, "done");
      tracing::debug!(%x, ?x.value);
    }`;
    expect((await setup(dir,source)).emit).toThrow(SyntaxError);
    expect((await setup(dir,source.replace("?x.value","?other").replace("x:u32","x:u32,other:bool"))).emit())
      .toContain('style: "display"');
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test("unit returns and failures in a return subscriber keep the span exit observable",()=>{
  const phases:string[]=[];
  const off=onSpanTransition((name,phase)=>phases.push(name+":"+phase));
  const fields=onSpan(e=>{if(e.field==="return")throw Error("observer failed");});
  try{
    const end=span("test",{}, {level:"debug",target:"app"});
    expect(()=>end({value:undefined})).toThrow("observer failed");
    expect(phases).toEqual(["test:enter","test:exit"]);
  }finally{fields();off();}
});
test("a formatter in a third module must implement the real trait for the selected receiver",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-tracing-fmt-"));
  try{
    const source=`use crate::model::Id as User;
#[tracing::instrument(level="debug")]
pub fn get(v:&User)->u32 { tracing::debug!(?v, "{:?} / {}", v, v); v.n }`;
    const fmt=`fn fmt(&self,f:&mut fmt::Formatter<'_>)->fmt::Result{self.n.fmt(f)}`;
    const valid=`use crate::model::Id; use std::fmt;
impl fmt::Debug for Id{${fmt}}
impl fmt::Display for Id{${fmt}}`;
    const check=async(implementation:string)=>(await setup(dir,source,"arm64",{implementation})).emit;
    const ts=(await check(valid))();
    expect(ts).toContain('"v": v');
    expect(ts).toContain('name: "v", style: "debug", value: v');
    for(const invalid of [
      valid.replace("use crate::model::Id;","struct Id{n:u32}"),
      valid.replace("fmt::Debug","Debug")+" trait Debug {}",
      valid.replace("fmt::Result","u32"),
      valid.replace("&mut fmt::Formatter","&fmt::Formatter"),
      valid.replace("fn fmt(&self","fn fmt(&mut self"),
      valid.replace("fn fmt","fn other"),
      valid.slice(0,valid.indexOf("impl fmt::Display")),
      valid+"impl fmt::Debug for Id{"+fmt+"}",
    ])expect(await check(invalid)).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

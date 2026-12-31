import {expect,test} from "bun:test";
import {mkdtempSync,mkdirSync,rmSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";

const model=`
pub struct Context<'r> { pub value:&'r u32 }
pub mod keys {
    pub type Input<'r> = u32;
    pub type Output<'r> = super::Context<'r>;
    pub type Ref<'r> = &'r u32;
}
pub struct Table {
    pub increment:for<'scope> fn(Context<'scope>,keys::Input<'scope>)->u32,
    pub choose:for<'scope> fn(Context<'scope>,Context<'scope>)->keys::Output<'scope>,
    pub borrow:for<'scope> fn(Context<'scope>)->keys::Ref<'scope>,
    pub other:fn(u32)->u32,
}`;
const source=`
use crate::model::{Context,Table};
fn increment<'c>(a:Context<'c>,n:u32)->u32 { *a.value + n }
fn second<'l>(a:Context<'l>,b:Context<'l>)->Context<'l> { b }
fn borrow<'z>(v:Context<'z>)->&'z u32 { v.value }
pub fn install(table:&mut Table) {
    *table = Table { increment, choose: second, borrow, ..*table };
}
pub fn selected<'c>(table:&Table,a:Context<'c>,b:Context<'c>)->Context<'c> {
    let f=table.choose;
    f(a,b)
}
pub fn injected<'x>(callback:for<'r> fn(Context<'r>,Context<'r>)->Context<'r>,
                    a:Context<'x>,b:Context<'x>)->Context<'x> {
    callback(a,b)
}
`;
function setup(dir:string,body=source,fields=model,arch="arm64"){
  const base=join(dir,"sample"),src=join(base,"src"),out=join(dir,"out",arch);
  mkdirSync(src,{recursive:true});
  writeFileSync(join(base,"Cargo.toml"),'[package]\nname="sample"\nversion="0.1.0"\nedition="2024"\n');
  writeFileSync(join(src,"lib.rs"),"pub mod model; pub mod consumer;");
  writeFileSync(join(src,"model.rs"),fields);
  const file=join(src,"consumer.rs");
  writeFileSync(file,body);
  const index=moduleIndex(base,out,hostCfg(arch,"linux"));
  const target=index.target(file),resolver=index.resolver(file,target,()=>undefined,true);
  return {index,out,file,target,emit:()=>bodyModule(rustTokens(body,true),resolver.recordIndex!(),resolver)};
}
test("late-bound function table fields retain their own input and output regions",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-fn-table-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {index,out,file,target,emit}=setup(dir,source,model,arch);
      const code=emit();
      expect(code).toContain("table.increment = increment, table.choose = second, table.borrow = borrow");
      expect(code).toContain("return f(a, b)");
      expect(code).toContain("callback: <$r>(a0: Context<$r>, a1: Context<$r>) => Context<$r>");
      await Bun.write(target,code);
      await index.writePaths(new Map([[file,code]]));
      const input=await Bun.file(join(out,"src/@consumer.d.ts")).text();
      expect(input).toContain("increment: <$scope>(x0: Context<$scope>, x1: u32) => u32");
      expect(input).toContain("choose: <$scope>(x0: Context<$scope>, x1: Context<$scope>) => Context<$scope>");
      expect(input).toContain("borrow: <$scope>(x0: Context<$scope>) => u32");
      expect(input).not.toContain("keys");
      const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
      await Bun.write(main,`import {install,selected,injected} from "./src/consumer";
const first={value:7},last={value:19};
const table={
  increment: (c:typeof first,x:number)=>x-c.value,
  choose: (a:typeof first,b:typeof last)=>a,
  borrow: (_:typeof first)=>0,
  other: (n:number)=>n+1
};
const alias=table,keep=table.other;
if(selected(table,first,last)!==first)throw Error("wrong initial value");
install(table);
if(alias.other!==keep||alias.increment(first,2)!==9||alias.borrow(last)!==19)throw Error("update");
if(selected(alias,first,last)!==last||injected(alias.choose,first,last)!==last)throw Error("result");`);
      const checked=auditProbe(dir,target,cfg);
      expect(checked.causes).toBe(0);
      const built=buildProbe(dir,main,cfg);
      expect(built.causes).toBe(0);
      for(const cmd of [[process.execPath,main],[built.probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.stderr.toString()).toBe("");
        expect(run.exitCode).toBe(0);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("only the direct configured inline module supplies a provider alias",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-fn-table-"));
  try{
    const generated=model.replace("pub mod keys {","macro_rules! declare { ($name:ident) => { pub mod $name {")
      .replace("}\npub struct Table", "} }; } declare!(keys);\npub struct Table");
    expect(setup(dir,source,generated).emit()).toContain("table.choose = second");
    for(const changed of [
      generated.replace("pub type Input","type Input"),
      generated.replace("pub type Input<'r> = u32;","pub type Input<'r> = u16;"),
      generated.replace("pub type Output<'r> = super::Context<'r>;","pub type Output<'r> = Input<'r>;"),
      model.replace("pub type Output<'r> = super::Context<'r>;","pub type Output<'r> = Output<'r>;"),
      model.replace("pub type Ref<'r> = &'r u32;","pub type Ref<'r> = &'r mut u32;"),
      model.replace("pub type Input","#[cfg(any())] pub type Input"),
      model.replace("pub type Input","#[rewrite] pub type Input"),
      generated.replace("pub type Input","#[rewrite] pub type Input"),
    ])expect(()=>setup(dir,source,changed).emit()).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test("function pointer slots reject unproved receivers, captures and lifetime changes",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-fn-table-"));
  try{
    for(const bad of [
      source.replace("table:&mut Table","table:&Table"),
      source.replace("table:&mut Table","table:&mut Table, other:&mut Table").replace("..*table","..*other"),
      source.replace("choose: second","choose: second, choose: second"),
      source.replace("choose: second","choose: table.choose"),
      source.replace("choose: second","choose: |a,b| a"),
      source.replace("b:Context<'l>","b:&Context<'l>"),
      source.replace("b:Context<'l>","b:Context<'static>"),
      source.replace("second<'l>","second<'l,'extra>"),
      source.replace("b:Context<'l>)->Context<'l>","b:Context<'l>)->Context<'static>"),
      source.replace("pub fn selected<'c>","pub fn selected<'c,'s>").replace("b:Context<'c>","b:Context<'s>"),
      source.replace("callback:for<'r> fn","callback:for<'r> unsafe fn"),
      source.replace("callback:for<'r> fn","callback:for<'r> extern \"C\" fn"),
    ])expect(()=>setup(dir,bad).emit()).toThrow();
    for(const changed of [
      model.replace("pub other:fn","other:fn"),
      model.replace("pub other:fn(u32)->u32","pub other:u32"),
      model+"impl Drop for Table { fn drop(&mut self) { self.other=|v| v; } }",
      model+"use std::ops::Drop as Discard; impl Discard for Table { fn drop(&mut self) {} }",
      model.replace("pub increment:for<'scope>","pub increment:for<'scope,'extra>"),
      model.replace("pub increment:for<'scope>","pub increment:for<'scope: 'static>"),
    ])expect(()=>setup(dir,source,changed).emit()).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("qualified inline aliases select the actual impl and its lexical imports",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-fn-table-"));
  const fields=model.replace("pub type Input<'r> = u32;","pub type Input<'r> = <super::Raw as super::Select>::Item;")+`
pub struct Raw;
pub trait Select { type Item; }
impl Select for Raw { type Item = u32; }
pub trait Other { type Item; }
impl Other for Raw { type Item = u16; }
`;
  try{
    for(const arch of ["arm64","x64"]){
      const {index,file,emit,out,target}=setup(dir,source,fields,arch);
      const code=emit();
      expect(code).toContain("table.increment = increment");
      await Bun.write(target,code);
      await index.writePaths(new Map([[file,code]]));
      expect(auditProbe(dir,target,join(out,"tsconfig.json")).causes).toBe(0);
    }
    for(const invalid of [
      fields.replace("as super::Select","as super::Other"),
      fields.replace("Select for Raw","Select for u32"),
      fields.replace("type Item = u32;",""),
      fields.replace("type Item = u32;","type Item = <Raw as Select>::Item;"),
      fields.replace("type Item = u32;","#[rewrite] type Item = u32;"),
      fields.replace("type Item;","type Item; fn verify();"),
      fields+"impl Select for Raw { type Item = u16; }",
    ])expect(()=>setup(dir,source,invalid).emit()).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

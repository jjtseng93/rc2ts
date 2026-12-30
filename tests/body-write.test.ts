import {expect,test} from "bun:test";
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";

function fixture(dir:string,source:string,arch="arm64"){
  const base=join(dir,"sample"),lib=join(dir,"library"),out=join(dir,"out",arch);
  const put=(folder:string,name:string,text:string)=>{
    mkdirSync(folder,{recursive:true});
    writeFileSync(join(folder,name),text);
  };
  for(const name of ["core","std","sample"]){
    const dep=name==="std"?'[dependencies]\ncore={path="../core"}\n':'';
    put(name==="sample"?base:join(lib,name),"Cargo.toml",'[package]\nname="'+name+'"\nedition="2024"\n'+dep);
  }
  put(join(lib,"core/src"),"lib.rs",`
    pub mod fmt {
      pub struct Formatter<'a>(&'a str);
      pub struct Error;
      pub type Result = core::result::Result<(),Error>;
      pub trait Debug {fn fmt(&self, f:&mut Formatter<'_>)->Result;}
      pub trait Display {fn fmt(&self, f:&mut Formatter<'_>)->Result;}
      pub trait Write {fn write_str(&mut self, s:&str)->Result;}
    }`);
  put(join(lib,"std/src"),"lib.rs","pub use core::fmt;");
  put(join(base,"src"),"lib.rs",source);
  const file=join(base,"src/lib.rs");
  const idx=moduleIndex(base,out,hostCfg(arch,"linux"),new Map(),lib),target=idx.target(file);
  const r=idx.resolver(file,target,()=>undefined,true);
  const ts=bodyModule(rustTokens(source,true),r.recordIndex!(),r);
  return {idx,target,ts,file,out};
}

const source=`
use std::fmt::{self,Formatter,Display};
pub struct Message(pub String,pub u32);
impl Display for Message {
    fn fmt(&self,f:&mut Formatter<'_>) -> fmt::Result {
        f.write_str("讀取")?;
        write!(f, " E{:04} {}",self.1,self.0)?;
        Ok(())
    }
}
pub struct Nested(pub Message);
impl fmt::Debug for Nested {
    fn fmt(&self, f: &mut Formatter<'_>) -> fmt::Result {
        let prefix = "🦀";
        writeln!(f,"{{{prefix} {0} {prefix}}}",self.0)?;
        fmt::Debug::fmt(&self.0.0,f)
    }
}
pub struct Cell(pub i32,pub String);
impl fmt::Debug for Cell {
    fn fmt(&self,f:&mut Formatter<'_>)->fmt::Result {
        f.debug_tuple("Cell").field(&self.0).field(&self.1).finish()
    }
}
pub struct Tail(pub u64);
impl Display for Tail {
    fn fmt(&self,f:&mut Formatter<'_>)->fmt::Result {
        Display::fmt(&self.0,f)
    }
}
pub fn write_all(f:&mut Formatter<'_>, n:u64,v:bool,word:&str)->fmt::Result{
    write!(f,"{n:016x} {v} {word:?}")?;
    writeln!(f)
}
use std::fmt::Write as _;
pub fn append(v:&mut String, x:u32) -> fmt::Result {
    v.write_char('🐟')?;
    write!(v,"#{x}")?;
    v.write_str("!")
}
pub fn consume(x:u32) -> Result<String,fmt::Error> {
    let mut v=String::new();
    write!(v,"<{x}>")?;
    append(&mut v, x)?;
    Ok(v)
}
fn note(log:&mut Vec<i32>,n:i32)->i32{log.push(n);n}
pub fn ordered(f:&mut Formatter<'_>, log:&mut Vec<i32>) -> fmt::Result{
    write!(f,"ready {1}/{0}/{1}",note(log,3),note(log,7))?;
    log.push(9);
    Ok(())
}
pub fn pair(f:&mut Formatter<'_>, m:&Message,t:&Tail)->fmt::Result{
    write!(f,"{} / {}",m,t)
}
pub fn open(f:&mut Formatter<'_>) -> fmt::Result {
    f.debug_struct("Record").field("valid",&true).finish_non_exhaustive()
}
`;

const success=String.raw`
import {Cell,Message,Nested,Tail,write_all,consume,ordered,pair,open} from "./lib";
import {FormatBuffer} from "@rc2ts/atomic-words";
const f=new FormatBuffer();
const message=new Message("資\n料🦀",22);
if(!new Nested(message).fmt(f).ok)throw Error("nested");
if(!new Cell(-12,"\t").fmt(f).ok)throw Error("tuple");
if(!write_all(f,19n,false,"檔案💡\n").ok)throw Error("write");
const s=consume(7),log:number[]=[];
if(!s.ok||!ordered(f,log).ok||!pair(f,message,new Tail(18446744073709551615n)).ok||!open(f).ok)
  throw Error("unexpected failure");
console.log(JSON.stringify([f.text,s.value,log]));
`;

const failure=String.raw`
import {Message,Nested,ordered,write_all} from "./lib";
import {FormatBuffer,type Result} from "@rc2ts/atomic-words";
class Stop extends FormatBuffer {
    readonly error=new Error("full");
    readonly calls:string[]=[];
    constructor(private limit:number){super();}
    override write_str(text:string):Result {
        this.calls.push(text);
        if(this.calls.length>this.limit)return {ok:false,error:this.error};
        return super.write_str(text);
    }
}
const trace:number[]=[];
const first=new Stop(0);
const result=ordered(first,trace);
if(result.ok||result.error!==first.error||first.calls.length!==1||trace.join(",")!=="3,7")throw Error("first");
const later=new Stop(2);
const failed=new Nested(new Message("🦀",7)).fmt(later);
if(failed.ok||failed.error!==later.error||later.calls.length!==3)throw Error("later");
console.log(JSON.stringify([trace,first.calls,later.calls]));
const end=new Stop(7);
const output=write_all(end,18446744073709551615n,true,"資\n🦀");
console.log(output.ok,JSON.stringify(end.calls));
import {Cell} from "./lib";
const cell=new Stop(2);
const field=new Cell(-9,"bad").fmt(cell);
if(field.ok||field.error!==cell.error||cell.calls.length!==3)throw Error("builder");
console.log(JSON.stringify(cell.calls));
`;

test("fmt writers preserve UTF-8, argument order, nested methods and the first error",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-body-write-"));
  try{
    const text='{🦀 讀取 E0022 資\n料🦀 🦀}\n"資\\n料🦀"Cell(-12, "\\t")0000000000000013 false "檔案💡\\n"\n'+
      'ready 7/3/7讀取 E0022 資\n料🦀 / 18446744073709551615Record { valid: true, .. }';
    const normal=JSON.stringify([text,"<7>🐟#7!",[3,7,9]])+"\n";
    const errors=[JSON.stringify([[3,7],["ready "],["{","🦀"," "]]),
      "false "+JSON.stringify(["ffffffffffffffff"," ","true"," ",'"',"資","\\n","🦀"]),
      JSON.stringify(["Cell","(","-9"]),""
    ].join("\n");
    for(const arch of ["arm64","x64"]){
      const {idx,target,file,ts,out}=fixture(dir,source,arch);
      expect(ts).toContain("type Write as _");
      expect(ts).toContain("f.debug_tuple(");
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[file,ts]]));
      const entry=join(out,"src/main.ts"),config=join(out,"tsconfig.json");
      const module=auditProbe(dir,target,config);
      expect(module.causes,module.log).toBe(0);
      for(const [code,expected] of [[success,normal],[failure,errors]]){
        await Bun.write(entry,code);
        const {probe,causes,log}=buildProbe(dir,entry,config);
        expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,entry],[probe]]){
          const run=Bun.spawnSync(cmd,{cwd:out});
          expect(run.exitCode,run.stderr.toString()).toBe(0);
          expect(run.stdout.toString()).toBe(expected);
        }
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("format validation checks destinations, names, trait identity, arguments and residuals",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-body-write-reject-"));
  try{
    const alias=source.replaceAll("Formatter","Sink").replace("self,Sink,Display","self,Formatter as Sink,Display");
    expect(fixture(dir,alias).ts).toContain("type Formatter as Sink");
    for(const [from,to] of [
      ["f:&mut Formatter","f:&Formatter"],
      ["{n:016x}","{n:016z}"],
      ["{n:016x}","{no_such_capture}"],
      ["{word:?}","{word:05}"],
      ["{1}/{0}/{1}","{1}/{1}/{1}"],
      ["{1}/{0}/{1}","{2}/{0}/{1}"],
      ["{1}/{0}/{1}","{1}/{0}/{1"],
      ["{0} {prefix}","{0:?} {prefix}"],
      ['write!(f, " E','write!(self, " E'],
      ["use std::fmt::Write as _;",""],
      ["v.write_char('🐟')",'v.write_char("🐟")'],
      ["Result<String,fmt::Error>","Result<String,u8>"],
      ["Display::fmt(&self.0,f)","Display::fmt(self.0,f)"],
      ["impl Display for Tail","impl fake::Display for Tail"],
      ['.field(&self.0)',".field(self.0)"],
      [".finish_non_exhaustive()",".finish_non_exhaustive(1)"],
      ["use std::fmt::{self","macro_rules! write { () => {()}; } use std::fmt::{self"],
      ["{n:016x}", "{n:016x} {word:#?}"]
    ])expect(()=>fixture(dir,source.replace(from,to)),from+" → "+to).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

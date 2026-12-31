import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,renameSync,rmSync,symlinkSync,unlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";

const base=join(import.meta.dir,"../compiler/rustc_errors/src/markdown");
const read=(file:string)=>readFileSync(join(base,file+".rs"),"utf8");
const desired=readFileSync(join(base,"tests/output.stdout"));
const core=`pub mod iter {
  pub mod sources {pub mod once {pub fn once<T>(value:T)->T{value}}}
  pub use sources::once::once;
}
pub mod str {pub mod converts {pub fn from_utf8(_b:&[u8])->&str{""}}pub use converts::from_utf8;}
pub mod mem {pub fn swap<T>(a:&mut T,b:&mut T){}}
pub mod cell {pub struct Cell<T>(T);}
pub mod io {pub mod write {pub trait Write{}} pub mod error {pub type Result<T> = T;}}`;
const std=`pub use core::{iter,mem,str,cell};
pub mod io {
  pub use core::io::write::Write;
  pub use core::io::error::Result;
  pub mod stdio {pub struct Stdout;pub fn stdout()->Stdout{Stdout}}
  pub use stdio::{Stdout,stdout};
}
pub mod path {pub struct PathBuf;}
pub mod fs {pub fn read(){}pub fn write(){}}
pub mod env {pub fn var_os(){}}
#[macro_export]
macro_rules! thread_local {
  ($($(#[$attr:meta])* static $id:ident:$ty:ty=$init:expr;)+)=>{$(const $id:$ty=$init;)+};
}`;
const names=["Black","Red","Green","Yellow","Blue","Magenta","Cyan","White"];
const palette=names.concat(names.map(n=>"Bright"+n));
const contract=`pub enum AnsiColor {${palette.join(",")}}
  pub enum Color {Ansi(AnsiColor)}
  pub struct Style {}
  pub struct Effects(u16);
  ${["BOLD","DIMMED","ITALIC","UNDERLINE","STRIKETHROUGH"].map((k,i)=>`
    impl Effects {pub const ${k}: Self=Self(1<<${i===4?11:i});}
    const META${i}: Metadata=Metadata{name:"${k}", escape:escape!("${i===4?9:i+1}")};`).join("\n")}
  impl AnsiColor {pub const fn on_default(self)->crate::Style{crate::Style::new().fg_color(Some(Color::Ansi(self)))}}
  impl Style {
    pub const fn fg_color(mut self,fg:Option<crate::Color>)->Self{self}
    pub const fn effects(mut self,effects:crate::Effects)->Self{self}
    pub fn emit(self,f:Formatter){self.effects.render().fmt(f)?;if let Some(fg)=self.fg{fg.render_fg().fmt(f)?;}}
    pub fn reset(self){if self!=Self::new(){RESET}else{""}}
    pub fn display(self,f:Formatter){if f.alternate(){self.render_reset().fmt(f)}else{self.fmt_to(f)}}
  }
  impl AnsiColor {pub fn as_fg_str(self){match self{${palette.map((name,i)=>
    'Self::'+name+'=>escape!("'+(i<8?3:9)+'","'+i%8+'")').join(",")}}}}`;

const anstream=`pub mod stream;mod auto;
pub use auto::AutoStream;
pub type Stdout=AutoStream<std::io::Stdout>;`;
const stream=`pub trait AsLockedWrite{}
pub trait RawStream{}
impl RawStream for std::io::Stdout{}
impl AsLockedWrite for std::io::Stdout{
  type Write<'w>=std::io::StdoutLock<'w>;
  #[inline]fn as_locked_write(&mut self)->Self::Write<'_>{self.lock()}
}`;
const auto=`use crate::stream::RawStream;
use crate::stream::AsLockedWrite;
pub struct AutoStream<S:RawStream>{inner:StreamInner<S>}
impl<S> AutoStream<S> where S:RawStream,{
  pub fn always(raw:S)->Self{if cfg!(windows){unreachable!()}else{Self::always_ansi(raw)}}
  pub fn always_ansi(raw:S)->Self{Self::always_ansi_(raw)}
  fn always_ansi_(raw:S)->Self{let inner=StreamInner::PassThrough(raw);AutoStream{inner}}
}
impl<S>std::io::Write for AutoStream<S>where S:RawStream+AsLockedWrite,{
  fn write_all(&mut self,buf:&[u8])->std::io::Result<()>{match &mut self.inner{
    StreamInner::PassThrough(w)=>w.as_locked_write().write_all(buf),_=>unreachable!()
  }}
  fn flush(&mut self)->std::io::Result<()>{match &mut self.inner{
    StreamInner::PassThrough(w)=>w.as_locked_write().flush(),_=>unreachable!()
  }}
}`;
const data={
  mod:read("mod"),parse:read("parse"),term:read("term"),"tests/term":read("tests/term")
};
type Unit=keyof typeof data;
type Changes=Partial<typeof data>&{std?:string;anstream?:string;auto?:string;stream?:string;stale?:Unit};

async function fixture(dir:string,arch:string,changes:Changes={}){
  const root=join(dir,"pkgs"),out=join(dir,"out"),sys=join(dir,"sys"),src=join(root,"app/src");
  const style=join(dir,"cache/anstyle-1.0.15"),dep=join(dir,"cache/anstream-0.6.21");
  for(const [name,folder,ver] of [
    ["app",join(root,"app"),"1.0.0"],["std",join(sys,"std"),"1.0.0"],["core",join(sys,"core"),"1.0.0"],
    ["anstream",dep,"0.6.21"],["anstyle",style,"1.0.15"]
  ]){
    const deps=name==="app"?'[dependencies]\nanstyle="1"\nanstream="0.6"\n':"";
    await Bun.write(join(folder,"Cargo.toml"),'[package]\nname="'+name+'"\nversion="'+ver+'"\nedition="2024"\n'+deps);
  }
  await Bun.write(join(sys,"core/src/lib.rs"),core);
  await Bun.write(join(sys,"std/src/lib.rs"),changes.std??std);
  await Bun.write(join(dep,"src/lib.rs"),changes.anstream??anstream);
  await Bun.write(join(dep,"src/stream.rs"),changes.stream??stream);
  await Bun.write(join(dep,"src/auto.rs"),changes.auto??auto);
  await Bun.write(join(style,"src/lib.rs"),contract);
  await Bun.write(join(src,"lib.rs"),"pub mod guide;");
  const file=(name:Unit)=>join(src,"guide",name+".rs");
  const cases:Unit[]=["parse","term","mod","tests/term"];
  const input=(name:Unit)=>(changes[name]??data[name]).replaceAll("crate::markdown","crate::guide").replace('"markdown"','"guide"');
  for(const name of cases)await Bun.write(file(name),input(name));
  const snapshot=join(src,"guide/tests/output.stdout");
  await Bun.write(snapshot,desired);
  await Bun.write(join(src,"guide/tests/input.md"),readFileSync(join(base,"tests/input.md")));
  const macros=new Map([["std",{file:join(sys,"std/src/lib.rs")}]]);
  const index=moduleIndex(root,out,hostCfg(arch,"linux"),macros,sys,[dep,style],undefined,undefined,undefined,{tests:true});
  const all=new Map<string,string>();
  const target=(name:Unit)=>index.target(file(name));
  for(const name of cases){
    const resolver=index.resolver(file(name),target(name),f=>all.get(f),true);
    const code=translate(input(name),target(name),resolver);
    all.set(file(name),changes.stale===name?code.replaceAll("export ",""):code);
    await Bun.write(target(name),code);
  }
  await index.writePaths(all);
  const emitted=(name:Unit)=>all.get(file(name))!;
  return {cases,emitted,input,target,main:target("tests/term"),snapshot,config:join(out,"tsconfig.json")};
}

test("writer snapshots preserve file bytes, mismatch diagnostics and the bless flag in JIT and AOT",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-terminal-snapshot-"));
  try{
    for(const arch of ["arm64","x64"]){
      const checkout=join(dir,arch),moved=join(dir,"moved-"+arch);
      const {target,main,config,cases,emitted,input,snapshot:original}=await fixture(checkout,arch);
      for(const key of cases){
        expect(similarity(input(key),emitted(key))).toBeGreaterThanOrEqual(.6);
        expect(emitted(key)).not.toContain(dir);
      }
      const audit=auditProbe(dir,target("mod"),config);expect(audit.causes,audit.log).toBe(0);
      const {probe,log,causes}=buildProbe(checkout,main,config);
      expect(causes,log).toBe(0);
      renameSync(checkout,moved);
      const move=(p:string)=>p.replace(checkout,moved),snapshot=move(original);
      for(const cmd of [[process.execPath,"--tsconfig-override="+move(config),move(main)],[move(probe)]]){
        function run(bless?:string){
          const env={...process.env};
          if(bless===undefined)delete env.RUSTC_BLESS;
          else env.RUSTC_BLESS=bless;
          return Bun.spawnSync(cmd,{cwd:dir,env});
        }
        const pass=run();expect(pass.exitCode,pass.stderr.toString()).toBe(0);
        expect(pass.stdout.length+pass.stderr.length).toBe(0);
        const bad=new Uint8Array([0xff,0,0xef,0xbb,0xbf]);
        await Bun.write(snapshot,bad);
        const fail=run("0");
        expect(fail.exitCode).not.toBe(0);
        expect(fail.stderr.toString()).toContain("markdown output mismatch");
        expect(fail.stdout.equals(Buffer.concat([Buffer.from("\n\nMarkdown output did not match. Expected:\n"),desired,Buffer.from("\n\n")]))).toBe(true);
        expect(readFileSync(snapshot).equals(bad)).toBe(true);
        const update=run("1");
        expect(update.exitCode,update.stderr.toString()).toBe(0);
        expect(update.stderr.toString()).toBe("blessed output at "+snapshot+"\n");
        expect(readFileSync(snapshot).equals(desired)).toBe(true);
        const saved=snapshot+".saved";
        renameSync(snapshot,saved);
        symlinkSync(saved,snapshot);
        const redirected=run("1");
        expect(redirected.exitCode).not.toBe(0);
        expect(redirected.stderr.toString()).toContain("redirected snapshot file");
        unlinkSync(snapshot);
        renameSync(saved,snapshot);
        const extra=join(dir,"pkgs/app/Cargo.toml");
        await Bun.write(extra,readFileSync(join(moved,"pkgs/app/Cargo.toml")));
        const ambiguous=run("1");
        expect(ambiguous.exitCode).not.toBe(0);
        expect(ambiguous.stderr.toString()).toContain("ambiguous Cargo manifest");
        unlinkSync(extra);
      }
      const detached=join(dir,"detached-"+arch);
      renameSync(move(probe),detached);
      const absent=Bun.spawnSync([detached],{cwd:moved,env:{...process.env,RUSTC_BLESS:"1"}});
      expect(absent.exitCode).not.toBe(0);
      expect(absent.stderr.toString()).toContain("missing matching Cargo manifest");
      expect(readFileSync(snapshot).equals(desired)).toBe(true);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);


test("renamed inherent methods and counters retain independent tests and a shared ANSI stdout",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-terminal-entry-"));
  try{
    const names=(s:string)=>s.replaceAll("parse_str","parse_text").replaceAll("write_anstream_buf","render")
      .replaceAll("create_stdout_bufwtr","writer").replaceAll("write_wrapping","wrap")
      .replaceAll("WIDTH","COLUMNS").replaceAll("link_url","target_url");
    const {target,config,main}=await fixture(dir,"arm64",{
      mod:names(data.mod).replace("parse::entrypoint","parse::scan").replace("term::entrypoint","term::emit"),
      parse:data.parse.replaceAll("entrypoint","scan"),
      term:names(data.term).replaceAll("entrypoint","emit"),
      "tests/term":names(data["tests/term"])
    });
    const entry=join(dir,"entry.ts");
    await Bun.write(entry,[
      "import { MdStream, MdTree, From_MdStream, writer } from "+JSON.stringify(target("mod").slice(0,-3))+";",
      "import { COLUMNS } from "+JSON.stringify(target("term").slice(0,-3))+";",
      "import { test_output, test_wrapping_write } from "+JSON.stringify(main.slice(0,-3))+";",
      'import { Vec } from "@rc2ts/term";',
      'COLUMNS.set(77); test_output(); test_wrapping_write(); test_output();',
      'if (COLUMNS.get() !== 77) throw Error("test thread leaked");',
      'const tree=MdStream.parse_text("# Heading");',
      'const copy=MdStream.clone(tree);',
      'if (copy===tree || copy.self===tree.self || !MdStream.eq(tree,copy)) throw Error("clone");',
      'const line=From_MdStream([MdTree.PlainText("ok")]);',
      'if (MdStream.debug(line)!==\'MdStream([PlainText("ok")])\') throw Error("debug");',
      'const buf=new Vec<number>();',
      'const blank=new Vec<number>();',
      'if (!MdStream.defaults().render(blank,null).ok || blank.data.length!==1 || blank.data[0]!==10) throw Error("default");',
      'if (MdTree.Heading(1,copy).stream!==copy.self) throw Error("nested stream");',
      'if (!tree.render(buf,null).ok) throw Error("render");',
      'const a=writer(), b=writer();',
      'a.write_all(buf.data).unwrap(); a.write_all([65]).unwrap(); b.write_all([66,10,67]).unwrap();',
      'a.flush().unwrap(); b.write_all([68]).unwrap();'
    ].join("\n"));
    const {probe,log,causes}=buildProbe(dir,entry,config);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,"--tsconfig-override="+config,entry],[probe]]){
      const result=Bun.spawnSync(cmd,{cwd:dir,env:{...process.env,RUSTC_BLESS:"0"}});
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString()).toBe("\x1b[1m\x1b[4m\x1b[96mHeading\x1b[0m\n\nAB\nCD");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("foreign writer, stale projection, invalid dispatch or modified test actions are rejected",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-terminal-reject-"));
  try{
    const t=data["tests/term"];
    const changes:Changes[]=[
      {anstream:anstream.replace("io::Stdout","io::Stderr")},
      {auto:auto.replace("StreamInner::PassThrough(raw)","StreamInner::Strip(raw)")},
      {auto:auto.replace("write_all(buf)","write(buf)")},
      {stream:stream.replace("self.lock()","other.lock()")},
      {std:std.replace("pub fn var_os()","pub fn var()")},
      {mod:data.mod.replace("term::entrypoint","parse::entrypoint")},
      {mod:data.mod.replace("parse::entrypoint(s)","parse::entrypoint(s.trim())")},
      {stale:"term"},{stale:"parse"},{stale:"mod"},
      {"tests/term":t.replace("MdStream::parse_str","MdStream::another")},
      {"tests/term":t.replace("buffer.as_slice()).unwrap()","other.as_slice()).unwrap()")},
      {"tests/term":t.replace("out.write_all(&output)","out.write_all(&[])")},
      {"tests/term":t.replace("line.len() <=","line.len() >=")},
      {"tests/term":t.replace("output.stdout","../different")},
      {"tests/term":t.replace("CARGO_MANIFEST_DIR","OUT_DIR")},
      {"tests/term":t.replace("RUSTC_BLESS","HOME")}
    ];
    for(const [i,input] of changes.entries())await expect(fixture(join(dir,String(i)),"arm64",input)).rejects.toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);

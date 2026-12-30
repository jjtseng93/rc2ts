import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,realpathSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {translationIndex} from "../src/main";
import {moduleIndex} from "../src/modules";
import {configuredItems,hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {AtomicUsize,Ordering,usize} from "../src/host-atomic-words";
import {auditProbe,buildProbe} from "./native-audit";

const root=realpathSync(resolve(import.meta.dir,"../compiler"));
const file=join(root,"rustc_thread_pool/src/sleep/counters.rs"),rs=readFileSync(file,"utf8");

// Resolve the same public reexports when there is no installed Rust source.
async function standardLibrary(dir:string){
  const lib=join(dir,"library");
  for(const name of ["core","std"]){
    const dep=name==="std"?'[dependencies]\ncore={path="../core"}\n':'';
    await Bun.write(join(lib,name,"Cargo.toml"),'[package]\nname="'+name+'"\nedition="2024"\n'+dep);
  }
  await Bun.write(join(lib,"core/src/lib.rs"),`
    pub mod fmt {
      pub struct Formatter<'a>(&'a str);
      pub type Result = ();
      pub trait Debug {fn fmt(&self, f: &mut Formatter<'_>) -> Result;}
    }
    pub mod sync { pub mod atomic {
      pub struct AtomicUsize(usize);
      pub enum Ordering { Relaxed, Release, Acquire, AcqRel, SeqCst }
    }}
    pub mod ops { mod deref {pub trait Deref {type Target; fn deref(&self)->&Self::Target;}} pub use deref::Deref; }
  `);
  await Bun.write(join(lib,"std/src/lib.rs"),"pub use core::{fmt,ops,sync};");
  return lib;
}

const runner=`
import {AtomicCounters,Counters,JobsEventCounter,THREADS_MAX} from "./rustc_thread_pool/src/sleep/counters";
import {AtomicUsize,Ordering,format,FormatBuffer} from "@rc2ts/atomic-words";
const seq=Ordering.SeqCst;
const unicode=new FormatBuffer();
unicode.debug_struct("檔案").field("內容","👩‍💻 é").finish();
if(unicode.text!=='檔案 { 內容: "👩\\\\u{200d}💻 e\\\\u{301}" }')throw Error(unicode.text);
const counters=AtomicCounters.new();
const dummy=JobsEventCounter.DUMMY;
if(THREADS_MAX!==65535n||!dummy.eq(JobsEventCounter.DUMMY)||dummy.as_usize()!==(1n<<64n)-1n||
  !dummy.is_active()||dummy.partial_cmp(new JobsEventCounter(5n))!==1)throw Error("derived value");
dummy._0=19n;
if(JobsEventCounter.DUMMY._0!==(1n<<64n)-1n)throw Error("associated const aliases previous read");
const old=counters.load(seq);
if(!old.jobs_counter().is_sleepy()||old.sleeping_threads()!==0n||old.inactive_threads()!==0n)throw Error("initial");
counters.add_inactive_thread();
const before=counters.load(seq);
if(!counters.try_add_sleeping_thread(before)||counters.try_add_sleeping_thread(before)||before.word!==65536n)throw Error("CAS");
if(counters.load(seq).awake_but_idle_threads()!==0n)throw Error("awake");
const mirror=new AtomicCounters({value:AtomicUsize.fromShared(counters.value.sharedBuffer())});
let calls=0;
let sleepy=true;
function should_step(j:JobsEventCounter){
  calls++;
  if(calls===1)mirror.add_inactive_thread();
  return j.is_sleepy()===sleepy;
}
const changed=counters.increment_jobs_event_counter_if(should_step);
if(calls!==2||!changed.jobs_counter().is_active()||changed.inactive_threads()!==2n||changed.sleeping_threads()!==1n)throw Error("retry");
if(!counters.increment_jobs_event_counter_if(should_step).jobs_counter().eq(changed.jobs_counter()))throw Error("skip");
if(counters.sub_inactive_thread()!==1n)throw Error("wake");
mirror.sub_sleeping_thread();
if(counters.sub_inactive_thread()!==0n)throw Error("drain");
const tuple=new FormatBuffer();
if(!changed.jobs_counter().fmt(tuple).ok)throw Error("tuple");
console.log(format("{:?} {}",changed,tuple.text));
const near=new AtomicCounters({value:AtomicUsize.new(0xffff_ffff_0000_0000n)});
sleepy=false;
if(near.increment_jobs_event_counter_if(should_step).word!==0n)throw Error("wrapping add");
const failed=AtomicCounters.new();
try{failed.sub_sleeping_thread();throw Error("no assertion");}
catch(e){console.log(String(e));}
if(failed.load(seq).word!==(1n<<64n)-1n)throw Error("fetch_sub");
const many=new AtomicCounters({value:AtomicUsize.new(0x0004_0003n)});
if(many.sub_inactive_thread()!==2n || Counters.new(0x0005_0002n).awake_but_idle_threads()!==3n)throw Error("min");
`;
test("standard traits, word atomics and debug assertions stay executable across both targets",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-body-standard-"));
  try{
    const library=await standardLibrary(dir);
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),cfg=hostCfg(arch,"linux");
      const opts=sourceOptions(["--compiler-targets","--library="+library]);
      const idx=translationIndex(root,out,cfg,opts),dest=idx.target(file);
      const resolver=idx.resolver(file,dest,()=>undefined,true);
      const generate=(s:string,flags=cfg)=>bodyModule(configuredItems(rustTokens(s,true),flags).tokens,
        resolver.recordIndex!(),{...resolver,cfg:flags});
      const ts=translate(rs,dest,resolver);
      expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("compare_exchange(");
      expect(ts).toMatch(/they incremented it\.\s+\/\/ #\[inline\]\s+is_sleepy\(/);
      expect(ts).toContain("let new_value = old_value.clone()");
      expect(generate(rs.replaceAll("jobs_counter","reading"))).toContain("this.reading()._0");
      for(const [a,b] of [["PartialOrd","Bogus"],["std::fmt::Debug","my::Debug"],
        ["fn fmt(&self","fn fmt(self"],["fmt: &mut","fmt: &"],["usize::MAX","usize::UNKNOWN"],
        ["AtomicUsize::new(0)","AtomicUsize::new(0u64)"],["Ordering::Relaxed","Ordering::Bogus"],
        ["16;","16u64;"],["{:016x}","{:016z}"],["&word)","&true, &word)"],["impl Fn","impl FnMut"]]){
        expect(()=>generate(rs.replace(a,b)),a).toThrow();
      }
      expect(()=>generate(rs+"\nfn other(){missing!();}")).toThrow();
      expect(()=>generate(rs,new Set(["target_pointer_width=32","target_has_atomic=64"]))).toThrow();
      await Bun.write(dest,ts);
      await idx.writePaths(new Map([[file,ts]]));
      const entry=join(out,"test.ts"),config=join(out,"tsconfig.json");
      await Bun.write(entry,runner);
      const audit=auditProbe(dir,dest,config);
      expect(audit.causes,audit.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,entry,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,"--tsconfig-override="+config,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe(
          'Counters { word: "0000000100020001", jobs: 1, inactive: 2, sleeping: 1 } JobsEventCounter(1)\n'+
          'Error: sub_sleeping_thread: old_value Counters { word: "0000000000000000", jobs: 0, inactive: 0, sleeping: 0 } had no sleeping threads\n');
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("a failed CAS reports the observed unsigned value without storing",()=>{
  const cell=AtomicUsize.new(usize.MAX),seq=Ordering.SeqCst;
  expect(cell.compare_exchange(0n,1n,seq,Ordering.Acquire)).toEqual({ok:false,error:usize.MAX});
  expect(cell.compare_exchange(usize.MAX,5n,seq,Ordering.Relaxed)).toEqual({ok:true,value:usize.MAX});
  expect(()=>cell.compare_exchange(5n,9n,seq,Ordering.Release)).toThrow(RangeError);
  expect(cell.fetch_sub(6n,seq)).toBe(5n);
  expect(cell.load(seq)).toBe(usize.MAX);
  expect(()=>usize.shr(1n,64n)).toThrow(RangeError);
});

test("standard trait identities and signatures are checked before emitting bodies",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-body-traits-"));
  try{
    const lib=await standardLibrary(dir),base=join(dir,"sample"),source=join(base,"src/lib.rs");
    await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
    const prefix="pub struct Slot(pub i32);";
    async function build(t:string){
      await Bun.write(source,prefix+t);
      const idx=moduleIndex(base,join(dir,"out"),hostCfg("arm64","linux"),new Map(),lib);
      const resolver=idx.resolver(source,idx.target(source),()=>undefined,true);
      return bodyModule(rustTokens(prefix+t,true),resolver.recordIndex!(),resolver);
    }
    const phrases=[
      "impl From<i32> for Slot {fn from(n:i32)->Self{Self(n)}}",
      "impl Into<i32> for Slot {fn into(self)->i32{self.0}}",
      "impl std::ops::Deref for Slot {type Target=i32; fn deref(&self)->&Self::Target{&self.0}}",
      "impl Default for Slot {fn default()->Self{Slot(0)}}",
      "impl Clone for Slot {fn clone(&self)->Self{Self(self.0)}}",
      "impl PartialEq for Slot {fn eq(&self,b:&Self)->bool{self.0==b.0}}",
      "impl AsRef<i32> for Slot {fn as_ref(&self)->&i32{&self.0}}",
    ];
    for(const phrase of phrases)expect(await build(phrase)).toContain("class Slot");
    const local=await build("trait Clone { fn clone(&self)->Self; }"+phrases[4]);
    expect(local).toContain("class Slot implements Clone<Slot>");
    expect(local).toContain("interface Clone<Self>");
    expect(local).toContain("clone(): Self;");
    for(const phrase of [phrases[0].replace("i32>","i64>"),phrases[1].replace("self)","&self)"),
      phrases[2].replace("type Target=i32;",""),phrases[3].replace("default()","other()"),
      phrases[4].replace("&self","self"),phrases[5].replace("b:&Self","b:Self"),
      "trait Clone { fn clone(&self)->i32; }"+phrases[4],phrases[6].replace("->&i32","->i32")]){
      await expect(build(phrase)).rejects.toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
});

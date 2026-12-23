import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {translateTree} from "../src/main";
import {parts} from "../src/item-syntax";
import {groupEnd,rustTokens} from "../src/rust";
import {attributes} from "../src/record-index";
import {matchRows} from "../src/record-repetitions";
import {moduleIndex} from "../src/modules";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";

// Use the same structure for phases with different names, payloads and results.
// The two matches below list their arms in a different order from the enum.
const phases=["LexicalAnalysis","MacroExpansion","NameResolution","TypeChecking","BorrowChecking",
  "TraitSelection","ConstantEvaluation","CodeGeneration","DependencyResolution","ObjectLinking"];
const events=phases.flatMap(phase=>[
  {name:phase+"Started",fields:"",pattern:"",keep:false,error:false},
  {name:phase+"Completed",fields:"(usize)",pattern:"(_)",keep:true,error:false},
  {name:phase+"Cancelled",fields:" { reason: u16 }",pattern:" { .. }",keep:false,error:true},
  {name:phase+"Failed",fields:"(u16, usize)",pattern:"(..)",keep:true,error:true},
]);
const payload="pub enum Notification {\n"+events.map(e=>"    "+e.name+e.fields+",").join("\n")+String.raw`
    LocalDiagnostic(usize, Outcome),
    DependencyState(Availability, usize),
}`;
const provider=String.raw`
#[derive(Copy, Clone)]
pub enum Availability { Ready, MissingArtifact, InvalidMetadata, }

macro_rules! status {
    ($name:ident) => {
        #[derive(Copy, Clone)]
        pub enum $name { Present, Absent }
    }
}
status! { Outcome }

macro_rules! methods {
    ($name:ident) => {
        impl $name {
            pub fn number(self) -> Option<u16> {
                match self { Self::Present => Some(0), Self::Absent => None }
            }
        }
    }
}
methods! { Outcome }

`+payload;

const consumer=String.raw`use crate::data::Notification as Event;
#[derive(PartialEq)]
pub enum Storage { Keep, Forget }
impl Event {
    /// 哪些事件要保留？📦
    pub fn should_store(&self) -> Storage {
        use Event::*;
        use Storage::*;
        match self {
            DependencyState(..) => Keep,
            LocalDiagnostic(..) => Forget,
`+[...events].reverse().map(e=>"            "+e.name+e.pattern+" => "+(e.keep?"Keep":"Forget")+",").join("\n")+String.raw`
        }
    }
    pub fn is_error(&self) -> bool {
        use Event::*;
        match self {
            LocalDiagnostic(_, result) => result.number().is_some(),
            DependencyState(state, _) => match *state {
                crate::data::Availability::Ready => false,
                crate::data::Availability::MissingArtifact | crate::data::Availability::InvalidMetadata => true,
            },
`+events.map(e=>"            "+e.name+(e.pattern||" { .. }")+" => "+e.error+",").join("\n")+String.raw`
        }
    }
}`;

async function fixture(){
  const tmp=mkdtempSync(join(tmpdir(),"rc2ts-payload-")),src=join(tmp,"compiler"),out=join(tmp,"output");
  const dir=join(src,"reports/src"),data=join(dir,"data.rs"),methods=join(dir,"methods.rs");
  await Bun.write(join(src,"reports/Cargo.toml"),'[package]\nname="reports"\nedition="2024"\n');
  await Bun.write(join(dir,"lib.rs"),"pub mod data;\npub mod methods;\n");
  await Bun.write(data,provider);
  await Bun.write(methods,consumer);
  return {tmp,src,out,data,methods};
}

test("typed cross-module matches preserve ordinals and evaluate only the selected arm",async()=>{
  const {tmp,src,out,data,methods}=await fixture();
  try{
    const results=await translateTree(src,out,undefined,undefined,{keepGoing:true});
    const m=moduleIndex(src,out),file=m.target(methods),decl=m.target(data).replace(/\.ts$/,".Notification.variants.ts");
    expect(results.errors.filter(e=>e.includes("methods.rs"))).toEqual([]);
    const body=readFileSync(file,"utf8"),defs=readFileSync(decl,"utf8");
    expect(similarity(consumer,body)).toBeGreaterThanOrEqual(.6);
    expect(similarity(payload,defs)).toBeGreaterThanOrEqual(.6);
    expect(body).toContain("哪些事件要保留？📦");
    expect(body).toContain("const result = self.input;");
    expect(body).toContain("return result.number() !== null;");
    expect(defs).toContain("LocalDiagnostic = (v0: usize, v1: Outcome)");
    expect(defs).toContain("tag(2)<{ reason: u16 }>");
    const entry=join(out,"verify.ts"),config=join(out,"tsconfig.json");
    await Bun.write(entry,String.raw`import {impl, Storage} from "./reports/src/methods";
import {Notification as Event} from "./reports/src/data.Notification.variants";
import {Availability} from "enum:reports::data::Availability";
class Report {
  calls=0;
  constructor(readonly n:number|null){}
  number(){this.calls++;return this.n}
}
const a=new Report(0),b=new Report(null);
const error=impl(Event.LocalDiagnostic(99,a)),other=impl(Event.LocalDiagnostic(0,b));
console.log(error.should_store()===Storage.Forget,a.calls);
console.log(error.is_error(),other.is_error(),a.calls,b.calls);
console.log(impl(Event.DependencyState(Availability.Ready,10)).is_error(),
    impl(Event.DependencyState(Availability.MissingArtifact,10)).is_error(),
    impl(Event.DependencyState(Availability.InvalidMetadata,10)).is_error());
console.log(impl(Event.TypeCheckingStarted).should_store()===Storage.Forget,
    impl(Event.MacroExpansionCancelled({reason:44})).is_error(),
    impl(Event.CodeGenerationFailed(19,71)).should_store()===Storage.Keep,
    impl(Event.ObjectLinkingCompleted(0)).is_error());
`);
    for(const path of [decl,file])expect(auditProbe(tmp,path,config).causes).toBe(0);
    const {probe,causes,log}=buildProbe(tmp,entry,config);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const run=Bun.spawnSync(cmd);
      expect(run.exitCode).toBe(0);
      expect(run.stdout.toString()).toBe("true 0\ntrue false 1 1\nfalse true true\ntrue true true false\n");
    }
  }finally{rmSync(tmp,{recursive:true,force:true});}
},45000);

test("reject a missing, misplaced or ill-typed branch before producing a table",async()=>{
  const {tmp,src,out,methods}=await fixture();
  try{
    for(const [source,why] of [
      [consumer.replace("LocalDiagnostic(_, result)","LocalDiagnostic(result)"),"arity"],
      [consumer.replace("LocalDiagnostic(_, result)","LocalDiagnostic(result, _)"),"unverified payload"],
      [consumer.replace("LocalDiagnostic(_, result)","LocalDiagnostic(_, _)"),"literal bool"],
      [consumer.replace(".number()",".missing()"),"unknown or ambiguous method"],
      [consumer.replace(".is_some()",".missing()"),"unsupported payload operation"],
      [consumer.replace("crate::data::Availability::Ready","crate::data::Availability::InvalidMetadata"),"overlapping"],
      [consumer.replace(" | crate::data::Availability::InvalidMetadata",""),"incomplete"],
      [consumer.replace("use Event::*;",""),"unknown or repeated"],
      [consumer.replace("DependencyState(..) => Keep,",""),"missing payload cases"],
      [consumer.replace("DependencyState(..) => Keep,","LocalDiagnostic(..) => Keep,"),"unknown or repeated"],
      [consumer.replace("TypeCheckingCancelled { .. }","TypeCheckingCancelled(_)"),"incorrect enum pattern"]
    ]){
      await Bun.write(methods,source);
      const index=moduleIndex(src,out),target=index.target(methods);
      expect(()=>translate(source,target,index.resolver(methods,target,()=>undefined,true)),why).toThrow(why);
    }
  }finally{rmSync(tmp,{recursive:true,force:true});}
},45000);

test("a borrowed value cannot use an unavailable, consuming or incorrectly typed input operation",async()=>{
  const {tmp,src,out,methods,data}=await fixture();
  try{
    for(const [before,after] of [
      ["#[derive(Copy, Clone)]\n        pub enum $name","pub enum $name"],
      ["pub fn number(self)","fn number(self)"],
      ["pub fn number(self)","pub fn number(self, key: usize)"],
      ["pub fn number(self)","pub fn number(&mut self)"],
      ["-> Option<u16>","-> u16"],
      ["impl $name {","impl Availability {"]
    ]){
      const next=provider.replace(before,after);
      expect(next).not.toBe(provider);
      await Bun.write(data,next);
      const index=moduleIndex(src,out),target=index.target(methods);
      expect(()=>translate(consumer,target,index.resolver(methods,target,()=>undefined,true)),after).toThrow();
    }
  }finally{rmSync(tmp,{recursive:true,force:true});}
},45000);

test("all constant decisions and discriminants correspond to the indexed Rust variants",()=>{
  const dir=join(import.meta.dir,".."),path="rustc_attr_ir/src/";
  const read=(file:string)=>readFileSync(join(dir,file),"utf8");
  const rs=read("compiler/"+path+"encode_cross_crate.rs"),ts=read("output/"+path+"encode_cross_crate.ts");
  expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
  const data=rustTokens(read("compiler/"+path+"data_structures.rs"));
  const open=data.findIndex((_,i)=>data[i-2]==="enum"&&data[i-1]==="AttributeKind"&&data[i]==="{");
  expect(open).toBeGreaterThan(0);
  const variants=parts(data.slice(open+1,groupEnd(data,open)-1));
  const names=variants.map(row=>row[attributes(row).end]);
  const source=rustTokens(rs),expected:string[][]=[];
  for(let i=0;i<source.length;i++){
    if(source[i]!=="match"||source[i+1]!=="self")continue;
    const end=groupEnd(source,i+2),arms=matchRows(source.slice(i,end),2)!;
    expect(arms.length).toBe(names.length);
    for(const {pattern,expr} of arms){
      if(expr.length===1)expected.push([pattern[0],String(names.indexOf(pattern[0])),expr[0]]);
    }
    i=end-1;
  }
  expect(expected.length).toBeGreaterThan(names.length);
  expect([...ts.matchAll(/^    (\w+): \[(\d+), (\w+)\],/gm)].map(m=>m.slice(1))).toEqual(expected);
});

test("merged callers use both projected constructors and selected input operations in JIT and native AOT",()=>{
  const tmp=mkdtempSync(join(tmpdir(),"rc2ts-cases-"));
  try{
    const entry=join(import.meta.dir,"payload-matches-aot.ts");
    const {probe,causes,log}=buildProbe(tmp,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const run=Bun.spawnSync(cmd,{cwd:tmp});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString()).toBe("true 0\ntrue 1\ntrue false\nfalse true true true\ntrue true false true true\n");
    }
  }finally{rmSync(tmp,{recursive:true,force:true});}
},45000);

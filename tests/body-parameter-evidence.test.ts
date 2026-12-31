import {expect,test} from "bun:test";
import {mkdtempSync,realpathSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {parameterEvidence} from "../src/body-parameter-evidence";
import {ParameterInput} from "../src/body-parameter-input";
import {StandardBindings} from "../src/body-standard-bindings";
import {parseBodyType} from "../src/body-type";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {fileSimilarity} from "../src/similarity-review";
import {collectionLibrary} from "./hash-package";
import {auditProbe,buildProbe} from "./native-audit";

const model=String.raw`pub trait Flag {
    const POLARITY: bool;
    fn enabled(&self) -> bool;
}
pub trait Provider {
    type Feature: Flag;
    fn feature(&self) -> Self::Feature;
}
pub struct Bit { pub value:bool }
impl Flag for Bit {
    const POLARITY: bool = true;
    fn enabled(&self) -> bool { self.value }
}

pub trait Source<'a> {
    type Value;
    const AVAILABLE: bool;
    fn current(&self) -> Self::Value;
    fn key(&self) -> &'a str;
}
pub struct Text<'a> { pub name: &'a str, pub value: u32 }
impl<'x> Source<'x> for Text<'x> {
    type Value=u32;
    const AVAILABLE:bool=true;
    fn current(&self)->u32 { self.value }
    fn key(&self)->&'x str { self.name }
}
`;
const source=String.raw`use crate::model::{Flag, Provider, Bit, Source, Text};
pub fn enabled<F:Flag>(flag:&F) -> bool { flag.enabled() }
pub fn check<P:Provider>(provider:&P) -> bool {
    let feature=provider.feature();
    enabled(&feature)
}
pub fn concrete(bit: &Bit) -> bool { enabled(bit) }

pub fn load<'q,S: Source<'q>>(src:&S, key:&Text<'q>) -> S::Value {
    src.current()
}
pub fn read_slot<'a>(slot:&Text<'a>) -> u32 { load(slot, slot) }
pub fn checked<'q,S: Source<'q,Value=u32>>(src:&S,key:&Text<'q>) -> u32 {
    if src.key() == key.name {
        src.current()
    } else {
        0
    }
}
pub fn read_checked<'a>(slot:&Text<'a>, key:&Text<'a>) -> u32 {
    checked(slot,key)
}
`;
const caller=String.raw`import {check,concrete,read_slot,read_checked} from "./src/consumer";
import type {Bit,Provider,Text} from "./src/@consumer";
class Host implements Provider {
    declare readonly Feature:Bit;
    constructor(public bit:Bit){}
    feature(){return this.bit;}
}
class Entry implements Text<string> {
    declare readonly Value:number;
    constructor(public name:string,public value:number){}
    key(){return this.name;}
    current(){return this.value;}
}
const bit:Bit={enabled(){return true;}};
const entry=new Entry("a",9),next=new Entry("b",8);
console.log(check(new Host(bit)),concrete(bit),read_slot(entry),read_checked(entry,next),read_checked(next,next));
`;
async function setup(dir:string,arch:string,rs=source,data=model){
  const root=join(dir,"app"),out=join(dir,arch),file=join(root,"src/consumer.rs");
  await Bun.write(join(root,"Cargo.toml"),'[package]\nname="app"\nversion="0.1.0"\nedition="2024"\n');
  await Bun.write(join(root,"src/lib.rs"),"pub mod model; pub mod consumer; pub mod other;");
  await Bun.write(join(root,"src/model.rs"),data);
  await Bun.write(join(root,"src/other.rs"),"pub trait Flag { const POLARITY:bool; fn enabled(&self)->bool; }");
  await Bun.write(file,rs);
  const index=moduleIndex(root,out,hostCfg(arch,"linux")),target=index.target(file);
  const resolver=index.resolver(file,target,()=>undefined,true);
  const emit=()=>bodyModule(rustTokens(rs,true),resolver.recordIndex!(),resolver);
  return {index,file,target,out,emit};
}

test("concrete arguments and associated inputs carry verified methods and exact result types",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-bound-input-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {index,file,target,out,emit}=await setup(dir,arch);
      const ts=emit();
      expect(fileSimilarity("consumer.rs",source,ts).rawScore).toBeGreaterThanOrEqual(.6);
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const api=await Bun.file(join(out,"src/@consumer.d.ts")).text();
      expect(api).toContain("readonly Feature: Flag;");
      expect(api).toContain("Text<$a> extends Source<$a>");
      expect(api).toContain("readonly Value: u32;");
      const cfg=join(out,"tsconfig.json"),main=join(out,"caller.ts");
      await Bun.write(main,caller);
      const audit=auditProbe(dir,target,cfg);
      expect(audit.causes,audit.log).toBe(0);
      const build=buildProbe(dir,main,cfg);
      expect(build.causes,build.log).toBe(0);
      for(const cmd of [[process.execPath,main],[build.probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString().trimEnd()).toBe("true true 9 0 8");
      }
      const wrong=join(out,"wrong.ts");
      await Bun.write(wrong,caller.replace("declare readonly Value:number","declare readonly Value:string"));
      expect(()=>auditProbe(dir,wrong,cfg)).toThrow(/TS(2416|2420|2345)/);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("missing or conflicting witnesses cannot satisfy a parameter input",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-bound-input-negative-"));
  try{
    for(const [a,b] of [
      ["type Feature: Flag;","type Feature;"],["type Feature: Flag;","type Feature: crate::other::Flag;"],
      ["impl Flag for Bit","impl crate::other::Flag for Bit"],["impl Flag for Bit","impl !Flag for Bit"],
      ["impl Flag for Bit","impl Bit"],["impl Flag for Bit","impl Flag for Text<'static>"],
      ["const POLARITY: bool = true;",""],["const POLARITY: bool = true;","const POLARITY:u32=1;"],
      ["const POLARITY: bool = true;","const POLARITY:bool=1;"],
      ["const POLARITY: bool = true;","const POLARITY:bool=true;const UNRELATED:bool=false;"],
      ["fn enabled(&self) -> bool {","fn enabled(&mut self) -> bool {"],
      ["fn enabled(&self) -> bool {","fn enabled(&self) -> u32 {"],
      ["type Value=u32;",""],["type Value=u32;","type Value=u32;type Value=u32;"],
      ["fn current(&self)->u32","fn current(&self)->bool"],
      ["fn key(&self)->&'x str { self.name }",""],
      ["fn key(&self)->&'x str","fn key(&self)->&'static str"],
      ["impl<'x> Source<'x> for Text<'x>","impl<'x> Source<'static> for Text<'x>"],
      ["impl<'x> Source<'x> for Text<'x>","impl<'x> Source<'x> for Text<'static>"],
      ["type Value;","type Value: crate::other::Flag;"]
    ]){
      expect(model).toContain(a);
      expect((await setup(dir,"arm64",source,model.replace(a,b))).emit,b).toThrow(SyntaxError);
    }
    const derived=model.replace("pub trait Flag {","pub trait Flag: Copy {")
      .replace("pub struct Bit","#[derive(Copy, Clone)] pub struct Bit");
    expect((await setup(dir,"arm64",source,derived)).emit).not.toThrow();
    for(const change of ["Copy","Clone"])
      expect((await setup(dir,"arm64",source,derived.replace("Copy, Clone",change))).emit).toThrow(/missing derived supertrait Copy/);
    const wrong=source.replace("Value=u32","Value=bool").replace("key:&Text<'q>) -> u32","key:&Text<'q>) -> bool");
    expect((await setup(dir,"arm64",wrong)).emit).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);

test("slot bounds use their declaration's parameter order and associated equalities",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-bound-slots-"));
  try{
    const data=`pub trait Read<K> { type Value; const OK:bool; fn at(&self,key:K)->Self::Value; }
pub trait Store<K> { type Reader: Read<K, Value=bool>; fn reader(&self)->Self::Reader; }`;
    const rs=`use crate::model::{Read,Store};
pub fn get<D: Read<u32, Value=bool>>(obj:&D) -> bool { obj.at(3) }
pub fn through<S: Store<u32>>(s:&S) -> bool { let reader=s.reader(); get(&reader) }`;
    const {file,out,target,index,emit}=await setup(dir,"arm64",rs,data);
    const ts=emit();
    await Bun.write(target,ts);
    await index.writePaths(new Map([[file,ts]]));
    const decl=await Bun.file(join(out,"src/@consumer.d.ts")).text();
    expect(decl).toContain("readonly Reader: Read<K> & Readonly<Record<\"Value\", bool>>;");
    expect(auditProbe(dir,target,join(out,"tsconfig.json")).causes).toBe(0);
    for(const bad of ["Read<bool, Value=bool>","Read<K>","Read<K, Value=u32>","Read<K, Missing=bool>"])
      expect((await setup(dir,"arm64",rs,data.replace("Read<K, Value=bool>",bad))).emit,bad).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
},30000);

test("compiler provenance impls include actual formatting paths, constants and supertrait evidence",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-provenance-"));
  try{
    const root=realpathSync(join(import.meta.dir,"../compiler"));
    const file=join(root,"rustc_const_eval/src/interpret/call.rs");
    const library=await collectionLibrary(dir,"pub use core::fmt;");
    const core=join(library,"core/src/lib.rs");
    await Bun.write(core,(await Bun.file(core).text())+"\npub mod fmt;");
    await Bun.write(join(library,"core/src/fmt.rs"),
      "pub type Result=core::result::Result<(),Error>; pub struct Error; pub struct Formatter<'a>{pub value:&'a str} "+
      "pub trait Debug { fn fmt(&self, f:&mut Formatter<'_>)->Result; }");
    for(const arch of ["arm64","x64"]){
      const index=moduleIndex(root,join(dir,arch),hostCfg(arch,"linux"),new Map(),library);
      const resolver=index.resolver(file,index.target(file),()=>undefined,true),ctx=resolver.recordIndex!();
      const space=new StandardBindings(ctx,[],resolver.cfg);
      const path=["rustc_middle","mir","interpret","Provenance"],trait=ctx.scope.find(path)!;
      const def=space.infer.catalog.declaration(trait);
      if(def.kind!=="trait")throw SyntaxError("missing Provenance");
      const b=new ParameterInput(space,trait,def,[],path,{name:"P",args:[],parameter:true},new Map());
      const verify=(name:string)=>{
        const path=parseBodyType(rustTokens("rustc_middle::mir::interpret::"+name));
        const input=space.infer.resolve(path,new Map());
        return parameterEvidence(space,b,input,[],new Map());
      };
      expect(verify("CtfeProvenance").size).toBe(0);
      expect(verify("AllocId").size).toBe(0);
      expect(()=>verify("Pointer")).toThrow(/missing concrete implementation/);
      expect(space.publish().join("\n")).toContain("Provenance");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

import {expect,test} from "bun:test";
import {mkdtempSync,realpathSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {BodyInference} from "../src/body-inference";
import {BodyObligations} from "../src/body-obligations";
import {specializeInput} from "../src/body-specialized";
import {parseBodyType} from "../src/body-type";
import {show,type Variables} from "../src/body-values";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {fileSimilarity} from "../src/similarity-review";
import {auditProbe,buildProbe} from "./native-audit";

const model=String.raw`pub trait Permit<'a> { fn code(&self) -> u32; }
pub struct Key<'a> { pub name: &'a str, pub code: u32 }
pub struct Badge<'a> { pub name: &'a str, pub code: u32 }
pub struct Guest<'a> { pub name: &'a str, pub code: u32 }
impl<'a> Permit<'a> for Key<'a> { fn code(&self)->u32 { self.code } }
impl<'a> Permit<'a> for Badge<'a> { fn code(&self)->u32 { self.code } }

pub struct Holder<'a,T> { pub owner: &'a str, pub token:T }
impl<'a,T:Permit<'a>> Holder<'a,T> {
    pub fn checked(&self) -> &T { &self.token }
}

pub struct List<T>(pub T);
impl<'a> List<Key<'a>> {
    pub fn principal(&self) -> &Key<'a> { &self.0 }
}
`;
const source=String.raw`use crate::model::{Key, Badge, Guest, Holder, List};
pub fn read<'a>(v:&Holder<'a,Key<'a>>, list:&List<Key<'a>>) -> u32 {
    v.checked().code + list.principal().code
}
pub fn read_badge<'a>(v:&Holder<'a,Badge<'a>>) -> u32 { v.checked().code }
pub fn same_code<'a>(guest:&Guest<'a>, list:&List<Key<'a>>) -> bool {
    guest.code == list.principal().code
}
`;
const caller=String.raw`import {read,read_badge,same_code} from "./src/consumer";
import type {Holder,List,Key,Badge,Guest} from "./src/@consumer";
const key:Key<string>={code:21},badge:Badge<string>={code:14},visitor:Guest<string>={code:5};
const list:List<Key<string>>={principal(){return key;}};
const holder:Holder<string,Key<string>>={checked(){return key;}};
const other:Holder<string,Badge<string>>={checked(){return badge;}};
console.log(read(holder,list),read_badge(other),same_code(visitor,list));
`;

async function setup(dir:string,arch:string,rs=source,data=model){
  const root=join(dir,"app"),out=join(dir,arch),file=join(root,"src/consumer.rs");
  await Bun.write(join(root,"Cargo.toml"),'[package]\nname="app"\nversion="0.1.0"\nedition="2024"\n');
  await Bun.write(join(root,"src/lib.rs"),"pub mod model; pub mod consumer;");
  await Bun.write(join(root,"src/model.rs"),data);
  await Bun.write(file,rs);
  const index=moduleIndex(root,out,hostCfg(arch,"linux")),target=index.target(file);
  const resolver=index.resolver(file,target,()=>undefined,true);
  const emit=()=>bodyModule(rustTokens(rs,true),resolver.recordIndex!(),resolver);
  return {index,file,target,out,emit};
}

test("restricted receiver inputs specialize their method sets by type identity and nested lifetime",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-specializations-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {index,file,target,out,emit}=await setup(dir,arch);
      const ts=emit();
      expect(fileSimilarity("consumer.rs",source,ts).rawScore).toBeGreaterThanOrEqual(.6);
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const api=await Bun.file(join(out,"src/@consumer.d.ts")).text();
      expect(api).toContain("[T] extends [Key<infer $region0>]");
      expect(api).toContain("principal(): Key<$region0>;");
      expect(api).toContain("checked(): Key<$a>;");
      expect(api).toContain("checked(): Badge<$a>;");
      const cfg=join(out,"tsconfig.json"),main=join(out,"caller.ts");
      await Bun.write(main,caller);
      const audit=auditProbe(dir,target,cfg);
      expect(audit.causes,audit.log).toBe(0);
      const build=buildProbe(dir,main,cfg);
      expect(build.causes,build.log).toBe(0);
      for(const cmd of [[process.execPath,main],[build.probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString().trimEnd()).toBe("42 14 false");
      }
      if(arch==="arm64")for(const [type,method] of [
        ["Holder<string,Guest<string>>","checked"],["Holder<string,Key<number>>","checked"],
        ["List<Badge<string>>","principal"],["List<Guest<string>>","principal"]
      ]){
        const invalid=join(out,"invalid.ts");
        await Bun.write(invalid,caller+"\nexport function wrong(v:"+type+"){return v."+method+"();}\n");
        expect(()=>auditProbe(dir,invalid,cfg),type).toThrow(/TS2339/);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("specialization still verifies exact receiver, implementation, arguments and trait witness",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-specialization-errors-"));
  try{
    for(const [rs,data] of [
      [source.replace("Holder<'a,Key<'a>>","Holder<'a,Guest<'a>>"),model],
      [source.replace("List<Key<'a>>","List<Badge<'a>>"),model],
      [source.replace("read<'a>","read<'a,'b>").replace("Holder<'a,Key<'a>>","Holder<'a,Key<'b>>"),model],
      [source.replace("checked()","checked(false)"),model],
      [source,model.replace("pub fn principal","fn principal")],
      [source,model.replace("fn code(&self)->u32 { self.code }","")],
      [source,model.replace("pub fn principal(&self)","pub fn principal(&mut self)")],
      [source,model.replace("Permit<'a> for Key<'a>","Permit<'a> for Guest<'a>")],
      [source,model.replace("pub fn principal","pub fn principal<T>")],
    ])expect((await setup(dir,"arm64",rs,data)).emit).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
},45000);

test("actual interner bounds and nested predicate specializations preserve their lifetimes",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-interner-methods-"));
  try{
    const root=realpathSync(join(import.meta.dir,"../compiler"));
    const file=join(root,"rustc_lint/src/deref_into_dyn_supertrait.rs");
    for(const arch of ["arm64","x64"]){
      const index=moduleIndex(root,join(dir,arch),hostCfg(arch,"linux"));
      const reader=new BodyInference(index.resolver(file,index.target(file),()=>undefined,true).recordIndex!().scope);
      const proof=new BodyObligations(reader);
      const vars:Variables=new Map(["$q","$z"].map(name=>[name,{name,args:[],parameter:true,region:true}]));
      const type=(s:string)=>reader.resolve(parseBodyType(rustTokens(s)),vars);
      const apply=(s:string,name:string)=>{
        const t=type(s),m=reader.method(t,name,{strict:true,static:false,mutable:false});
        if(!m)throw SyntaxError("missing "+name);
        return specializeInput(reader,proof,t,m,false,new Map(),[]);
      };
      const bound=apply("ty::EarlyBinder<'q,ty::Ty<'q>>","instantiate_identity");
      expect(show(bound.result)).toBe("Unnormalized<TyCtxt<$tcx>, Ty<$tcx>>");
      expect(()=>apply("ty::EarlyBinder<'q,ty::Ty<'z>>","instantiate_identity")).toThrow(/TypeFoldable/);
      const nested=apply("ty::List<ty::PolyExistentialPredicate<'q>>","principal");
      expect(nested.params).toEqual(["$region0"]);
      expect(show(nested.result)).toBe("Option<Binder<$region0, ExistentialTraitRef<$region0>>>");
      expect(()=>apply("ty::List<ty::Ty<'q>>","principal")).toThrow(/missing principal/);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

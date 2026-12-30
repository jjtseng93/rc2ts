import {expect,test} from "bun:test";
import {mkdtempSync,realpathSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";

const records=`
pub struct Key {pub id:i32}
pub struct Short {pub id:i32}
pub struct Wrapped {pub key:Key}
impl Short {
    pub fn expand(self)->Key {Key{id:self.id+10}}
}
`;
const common=`
use crate::records::{Key,Short,Wrapped};
pub trait Token<K> {fn convert(self)->K;}
impl<K> Token<K> for K {fn convert(self)->K {self}}
impl Token<Key> for Short {
    #[inline(always)]
    fn convert(self)->Key {self.expand()}
}
impl Token<Key> for Wrapped {fn convert(self)->Key {self.key}}
pub struct Reader;
impl Reader {
    pub fn apply(&self,k:impl Token<Key>)->i32 { k.convert().id }
    pub fn plain(&self,k:Key)->i32 {k.id}
    pub fn next(&mut self)->Short {Short{id:4}}
}
`;
const user=`
use crate::records::{Short,Wrapped,Key};
use crate::common::Reader;
pub fn project(r:&Reader,x:Short,y:Wrapped,z:Key)->i32 {
    r.apply(x)+r.apply(y)+r.apply(z)
}
pub fn computed(r:&Reader,f:&mut Reader)->i32 {r.apply(f.next())}
pub fn id(k:&Key)->i32 {k.id}
`;
async function setup(dir:string,arch:string,model=common,data=records,source=user){
  const base=join(dir,"sample"),out=join(dir,arch),file=join(base,"src/run.rs"),dep=join(base,"src/records.rs");
  await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
  await Bun.write(join(base,"src/lib.rs"),"pub mod run; pub mod common; pub mod records;");
  await Bun.write(join(base,"src/common.rs"),model);
  await Bun.write(dep,data);
  await Bun.write(file,source);
  const idx=moduleIndex(base,out,hostCfg(arch,"linux"));
  const emit=(f:string,text:string,provider?:string)=>{
    const r=idx.resolver(f,idx.target(f),p=>p===dep?provider:undefined,true);
    return bodyModule(rustTokens(text,true),r.recordIndex!(),r);
  };
  return {idx,file,out,dep,render:()=>emit(dep,data),run:(provider?:string)=>emit(file,source,provider)};
}
const entry=`import {computed,id,project} from "./run";
import {Short} from "./records";
const seen:number[]=[];
let calls=0;
const reader={
  apply(v:{id:number}) { seen.push(id(v)); return v.id; },
  next() { calls++; return new Short({id:4}); }
};
if(project(reader,new Short({id:1}),{key:{id:2}},{id:3})!==16)throw Error("projection");
if(computed(reader,reader)!==14||calls!==1||seen.join(",")!=="11,2,3,14")throw Error("evaluation order");
`;
test("conversion parameters invoke the selected method or field before the receiving call",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-convert-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {idx,file,out,dep,render,run}=await setup(dir,arch);
      const provider=render(),code=run(provider);
      expect(code).toContain("r.apply(x.expand())");
      expect(code).toContain("r.apply(y.key)");
      expect(code).toContain("r.apply(z)");
      expect(code).toContain("r.apply(f.next().expand())");
      const modules=new Map([[file,code],[dep,provider]]);
      for(const [f,s] of modules)await Bun.write(idx.target(f),s);
      await idx.writePaths(modules);
      const config=join(out,"tsconfig.json"),main=join(out,"src/main.ts");
      await Bun.write(main,entry);
      for(const f of modules.keys())expect(auditProbe(dir,idx.target(f),config).causes).toBe(0);
      const built=buildProbe(dir,main,config);
      expect(built.causes,built.log).toBe(0);
      for(const cmd of [[process.execPath,main],[built.probe]]){
        const result=Bun.spawnSync(cmd,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("conversion lookup refuses an unproven identity, extra effects and incompatible inputs",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-convert-errors-"));
  try{
    for(const [model,data,source] of [
      [common.replace("->K {self}","->K {panic!()}"),records,user],
      [common.replace("self.expand()","let _n=self.id; self.expand()"),records,user],
      [common.replace("self.expand()","self.expand(2)"),records,user],
      [common.replace("for Short","for Reader"),records,user],
      [common+common.slice(common.indexOf("impl Token<Key> for Short"),common.indexOf("impl Token<Key> for Wrapped")),records,user],
      [common,records.replace("pub fn expand","fn expand"),user],
      [common,records.replace("pub key:Key","key:Key"),user],
      [common,records.replace("expand(self)->Key","expand(self)->Short"),user],
      [common,records,user.replace("r.apply(x)","r.plain(x)")],
      [common,records,user.replace("x:Short","x:&Short")],
    ]){
      const {run}=await setup(dir,"arm64",model,data,source);
      expect(()=>run()).toThrow(SyntaxError);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("direct and generated query parameters follow the configured conversion impl",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-convert-queries-"));
  try{
    const root=realpathSync(resolve(import.meta.dir,"../compiler"));
    const file=join(root,"rustc_hir_analysis/src/check/entry.rs");
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),idx=moduleIndex(root,out,hostCfg(arch,"linux"),new Map(),undefined,
        [],undefined,undefined,new Map([["CFG_RELEASE","test"]]));
      const target=idx.target(file),r=idx.resolver(file,target,()=>undefined,true);
      const sample=`
use rustc_span::def_id::{LocalDefId,DefId};
use rustc_middle::ty::TyCtxt;
pub fn lookup<'tcx>(tcx:TyCtxt<'tcx>,local:LocalDefId,global:DefId) {
    let _name=tcx.item_name(local);
    let _kind=tcx.def_kind(local);
    let _other=tcx.def_kind(global);
}
`;
      const code=bodyModule(rustTokens(sample,true),r.recordIndex!(),r);
      expect(code).toContain("tcx.item_name(local.to_def_id())");
      expect(code).toContain("tcx.def_kind(local.to_def_id())");
      expect(code).toContain("tcx.def_kind(global)");
      await Bun.write(target,code);
      await idx.writePaths(new Map([[file,code]]));
      const types=await Bun.file(join(out,"rustc_hir_analysis/src/check/@entry.d.ts")).text();
      expect(types).toContain("to_def_id(): DefId;");
      expect(types).toContain("def_kind(x0: DefId): DefKind;");
      expect(auditProbe(dir,target,join(out,"tsconfig.json")).causes).toBe(0);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";

const source=`
use rustc_middle::ty;

pub fn is_bool<'tcx>(t:ty::TyKind<'tcx>)->bool {
    match t { ty::Bool => true, _ => false }
}
pub fn record<'tcx>(t:ty::TyKind<'tcx>)->bool {
    match t { ty::Adt(data, _) => data.did().is_local(), _ => false }
}
pub fn inner<'tcx>(t:ty::TyKind<'tcx>)->bool {
    match t { ty::Ref(_, ty, _) => is_bool(ty.kind()), _ => false }
}
pub fn local_fn<'tcx>(t:ty::TyKind<'tcx>)->bool {
    match t { ty::FnDef(id, _) => id.is_local(), _ => false }
}
`;
test("the compiler's Interner implementation supplies the actual types inside TyKind",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-associated-fields-"));
  try{
    const base=resolve(import.meta.dir,"../compiler");
    const file=join(base,"rustc_lint/src/for_loops_over_fallibles.rs");
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),idx=moduleIndex(base,out,hostCfg(arch,"linux"));
      const target=idx.target(file),resolver=idx.resolver(file,target,()=>undefined,true);
      const run=(s:string)=>bodyModule(rustTokens(s,true),resolver.recordIndex!(),resolver);
      expect(()=>run(source.replace("data.did()","data.kind()"))).toThrow(SyntaxError);
      expect(()=>run(source.replace("ty::Adt(","ty::Misspelled("))).toThrow(SyntaxError);
      const code=run(source);
      expect(code).toContain("t: ty.TyKind<$tcx>");
      expect(code).toContain("return id.is_local()");
      await Bun.write(target,code);
      await idx.writePaths(new Map([[file,code]]));
      const main=join(out,"main.ts"),config=join(out,"tsconfig.json");
      await Bun.write(main,`import {is_bool,record,inner,local_fn} from "./rustc_lint/src/for_loops_over_fallibles";
class Id {constructor(private id:number){} is_local(){return this.id===0;}}
class Data {did(){return new Id(0);}}
class Reference {kind(){return {tag:"Bool" as const};}}
console.log(is_bool({tag:"Bool"}),is_bool({tag:"Char"}));
console.log(record({tag:"Adt",_0:new Data()}),record({tag:"Char"}));
console.log(inner({tag:"Ref",_1:new Reference()}),inner({tag:"Bool"}));
console.log(local_fn({tag:"FnDef",_0:new Id(0)}),local_fn({tag:"FnDef",_0:new Id(4)}));`);
      const audit=auditProbe(dir,target,config);
      expect(audit.causes,audit.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,main,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const r=Bun.spawnSync(cmd,{cwd:out});
        expect(r.exitCode,r.stderr.toString()).toBe(0);
        expect(r.stdout.toString()).toBe("true false\n".repeat(4));
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("a same-named type or an incomplete trait implementation cannot supply a payload",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-associated-owner-"));
  const model=`
    pub trait Source { type Data; fn active(&self)->bool; }
    pub trait Other { type Data; }
    pub struct Config;
    impl Source for Config { type Data = i32; fn active(&self)->bool{true} }
    impl Other for Config { type Data = bool; }
    pub enum Value<S:Source> { None, Some(S::Data) }
    pub type Token = Value<Config>;
  `;
  const consumer=`
    use crate::model as data;
    pub fn read(t:data::Token)->i32 {
        match t { data::Value::Some(data)=>data, data::Value::None=>0 }
    }
  `;
  try{
    const file=join(dir,"src/input.rs");
    await Bun.write(join(dir,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"');
    await Bun.write(join(dir,"src/lib.rs"),"pub mod input; pub mod model;");
    await Bun.write(file,consumer);
    async function render(m:string){
      await Bun.write(join(dir,"src/model.rs"),m);
      const idx=moduleIndex(dir,join(dir,"out"),hostCfg("arm64"));
      const scope=idx.resolver(file,idx.target(file),()=>undefined,true);
      return bodyModule(rustTokens(consumer,true),scope.recordIndex!(),scope);
    }
    expect(await render(model)).toContain("case \"Some\"");
    for(const bad of [
      model.replace("impl Source for Config","impl Other for Config"),
      model.replace("type Data = i32;",""),
      model.replace("type Data = i32;","type Data = bool;"),
      model.replace("fn active(&self)->bool{true}",""),
      model.replace("S:Source","S:Other"),
      model.replace("S::Data","S::Unknown"),
    ])await expect(render(bad)).rejects.toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("generic Interner inputs keep the implementor's Ty and selected methods",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-interner-params-"));
  const source=`use crate::Interner;
pub fn read<I: Interner>(cx:I, input:I::Ty) -> I::Ty {
    let _active=cx.next_trait_solver_globally();
    input
}
pub fn again<J>(cx:J, input:J::Ty) -> J::Ty where J: Interner {
    read(cx,input)
}`;
  try{
    const base=resolve(import.meta.dir,"../compiler");
    const file=join(base,"rustc_type_ir/src/generic_arg.rs");
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),index=moduleIndex(base,out,hostCfg(arch,"linux"));
      const target=index.target(file),r=index.resolver(file,target,()=>undefined,true);
      const run=(s:string)=>bodyModule(rustTokens(s,true),r.recordIndex!(),r);
      const ts=run(source);
      expect(ts).toContain('read<I extends Interner>(cx: I, input: I["Ty"]): I["Ty"]');
      expect(ts).toContain("cx.next_trait_solver_globally()");
      expect(ts).toContain('again<J extends Interner>(cx: J, input: J["Ty"]): J["Ty"]');
      for(const bad of [
        source.replace("I::Ty","I::Missing"),
        source.replace("-> I::Ty","-> I::DefId"),
        source.replace("next_trait_solver_globally()","unknown()"),
        source.replace("next_trait_solver_globally()","next_trait_solver_globally(true)"),
        source.replace("input:J::Ty","input:J::DefId"),
        source.replace("input:J::Ty","input:i32"),
        source.replace("J: Interner","J: Unknown"),
        source.replace("cx:I","cx:&I"),
      ])expect(()=>run(bad),bad).toThrow(SyntaxError);
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const config=join(out,"tsconfig.json"),main=join(out,"main.ts");
      await Bun.write(main,`import {read,again} from "./rustc_type_ir/src/generic_arg";
class Db {
    declare readonly Ty: string;
    calls=0;
    next_trait_solver_globally(){this.calls++;return true;}
}
const db=new Db();
const first:string=read(db,"🦀");
const second:string=again(db,"台灣");
console.log(first,second,db.calls);`);
      const audit=auditProbe(dir,target,config);
      expect(audit.causes,audit.log).toBe(0);
      const {causes,log,probe}=buildProbe(dir,main,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const result=Bun.spawnSync(cmd,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe("🦀 台灣 2\n");
      }
    }
  }finally{rmSync(dir,{force:true,recursive:true});}
},90000);

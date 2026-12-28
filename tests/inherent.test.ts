import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {inherentModule} from "../src/inherent-module";
import {auditProbe,buildProbe} from "./native-audit";
import {project} from "./inherent-aot";

const root=resolve(import.meta.dir,"..");
const read=(path:string)=>readFileSync(join(root,path),"utf8");
const id="rustc_infer/src/infer/projection";

test("inherent methods and free functions resolve external receiver fields, visibility, lifetimes and return types",async()=>{
  const tmp=mkdtempSync(join(tmpdir(),"rc2ts-inherent-"));
  try{
    const src=join(tmp,"src"),out=join(tmp,"out"),file=join(src,"sample/src/decide.rs");
    await Bun.write(join(src,"sample/Cargo.toml"),'[package]\nname="sample"\nversion="0.1.0"\nedition="2024"');
    await Bun.write(join(src,"sample/src/lib.rs"),`
      pub mod decide;
      pub mod library;
    `);
    await Bun.write(join(src,"sample/src/library.rs"),`
        pub struct Context<'a>{ pub choose:bool, private:bool, pub first:Value<'a>, pub second:Value<'a> }
        #[derive(Clone,Copy)] pub struct Value<'a>{ pub value:&'a str }
        impl<'a> Context<'a>{pub fn flag(&self)->bool{self.choose}}
    `);
    const sample=`
      use crate::library::{Context,Value};
      impl<'a> Context<'a>{
        pub fn decide(&self)->Value<'a>{
          let selected = if self.flag() {self.first} else {self.second};
          selected
        }
      }
      pub fn alternative<'a>(source:&Context<'a>)->Value<'a>{
        if !source.choose {source.second} else {source.first}
      }
    `;
    async function emit(rs:string){
      await Bun.write(file,rs);
      const index=moduleIndex(src,out,hostCfg("arm64"));
      const resolver=index.resolver(file,index.target(file),()=>undefined,true);
      return inherentModule(rustTokens(rs,"docs"),resolver.recordIndex!());
    }
    const ts=await emit(sample);
    expect(ts).toContain("function decide<$a>(self: Context<$a>): Value<$a>");
    expect(ts).toContain("function alternative<$a>(source: Context<$a>): Value<$a>");
    expect(await emit(sample.replaceAll("decide","select"))).toContain("function select");
    for(const changed of [sample.replace("source.choose","source.private"),sample.replace("source.first","source.absent"),
      sample.replace("self.flag()","self.flag(false)"),sample.replace("self.first","self.choose"),
      sample.replace("self.flag()","self.first"),sample.replace("self.flag()","self.unknown()")])
      await expect(emit(changed)).rejects.toThrow();
  }finally{rmSync(tmp,{recursive:true,force:true});}
});

test("projection creates and interns the expected clause before storing an obligation",()=>{
  const rs=read("compiler/"+id+".rs"),ts=read("output/"+id+".ts");
  expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.60);
  for(const kind of [true,false]){
    const events:string[]=[];
    project(events,kind,0,false);
    expect(events.join(" ")).toBe("solver id span kind "+(kind?"ty into-ty":"const into-const")+" alias term intern");
  }
  const events:string[]=[];
  expect(()=>project(events,true,0,true)).toThrow();
  expect(events.join(" ")).toBe("solver");
  for(const escape of [1,2]){
    events.length=0;
    expect(()=>project(events,false,escape,false)).toThrow("escaping bound vars");
    expect(events.join(" ")).toBe("solver id span kind const into-const alias"+(escape===2?" term":""));
  }
});

test("inherent caller and upcast projections have no native causes and execute both kinds",()=>{
  const cwd=mkdtempSync(join(tmpdir(),"rc2ts-inherent-aot-"));
  try{
    for(const file of [id,"rustc_type_ir/src/binder.Binder","rustc_middle/src/ty/predicate.Upcast","rustc_infer/src/traits/mod.Obligation"])
      expect(auditProbe(cwd,"output/"+file+".ts").causes).toBe(0);
    const {probe,causes}=buildProbe(cwd,"tests/inherent-aot.ts");
    expect(causes).toBe(0);
    const run=Bun.spawnSync([probe],{cwd});
    expect(run.exitCode).toBe(0);
    expect(run.stdout.toString().trim()).toBe("solver id span kind ty into-ty alias term intern solver id span kind const into-const alias term intern");
  }finally{rmSync(cwd,{recursive:true,force:true});}
},120000);

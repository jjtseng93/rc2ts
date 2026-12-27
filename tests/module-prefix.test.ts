import {expect,test} from "bun:test";
import {join} from "node:path";
import {rmSync,mkdtempSync} from "node:fs";
import {tmpdir} from "node:os";
import {moduleIndex} from "../src/modules";
import {lockedDependencies} from "../src/source-options";

async function fixture(run:(resolve:(source:string,dependency?:string)=>Promise<{
  scope:import("../src/record-index").RecordScope;
  statuses:()=>string[];
}>)=>Promise<void>){
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-prefix-")),src=join(dir,"src"),dest=join(dir,"out"),dep=join(dir,"registry/wrap-1.0.0");
  try{
    const file=join(src,"app/src/lib.rs"),lock=join(src,"app/Cargo.lock");
    const pkg=(id:string)=>'[package]\nname="'+id+'"\nversion="1.0.0"\nedition="2024"';
    await Bun.write(join(src,"app/Cargo.toml"),pkg("app")+'\n[dependencies]\nwrap="1"');
    await Bun.write(lock,'[[package]]\nname="app"\nversion="1.0.0"\ndependencies=["wrap"]\n[[package]]\nname="wrap"\nversion="1.0.0"');
    await Bun.write(join(dep,"Cargo.toml"),pkg("wrap"));
    await run(async(source,dependency)=>{
      await Bun.write(file,source);
      if(dependency)await Bun.write(join(dep,"src/lib.rs"),"pub struct Item; "+dependency);
      const index=moduleIndex(src,dest,undefined,undefined,undefined,dependency?[dep]:[],dependency?lockedDependencies([lock]):undefined);
      const scope=index.resolver(file,index.target(file),()=>undefined,true).recordIndex!().scope;
      return {scope,statuses:()=>index.audit().records.map(r=>r.status)};
    });
  }finally{rmSync(dir,{recursive:true,force:true});}
}
test("a same-named external leaf cannot recursively extend its own path",()=>fixture(async resolve=>{
  for(const source of ["use wrap::{wrap, Item};","use wrap::{Item, wrap};","use wrap::wrap; use wrap::Item;"]){
    const {scope,statuses}=await resolve(source);
    expect(scope.find(["Item"])?.external).toBe("wrap::Item");
    expect(scope.find(["wrap"])?.external).toBe("wrap::wrap");
    expect(scope.find(["wrap","Item"])?.external).toBe("wrap::Item");
    expect(statuses()).toEqual(["external","external"]);
  }
  const alias=await resolve("use wrap::sub as wrap; use wrap::Item;");
  expect(alias.scope.find(["Item"])?.external).toBe("wrap::sub::Item");
  const ambiguous=await resolve("use wrap::{wrap,Item};use ::wrap::Item as wrap;");
  expect(()=>ambiguous.scope.find(["Item"])).toThrow("重複名稱");
}));
test("locked dependencies distinguish macro, value, module and non-module type prefixes",()=>fixture(async resolve=>{
  const macro="#[macro_export] macro_rules! wrap {()=>{1};}";
  for(const source of ["use wrap::{wrap, Item};","use wrap::{Item, wrap};"]){
    for(const lib of [macro,"pub fn wrap() {}","pub const wrap:usize=1;",macro+"pub fn wrap() {}"]){
      const {scope,statuses}=await resolve(source,lib);
      expect(scope.find(["wrap"])?.kind).toBe(lib.includes("fn wrap")?"fn":lib.includes("const wrap")?"const":"macro");
      expect(scope.find(["Item"])?.owner.id).toBe("wrap");
      expect(scope.find(["wrap","Item"])?.owner.id).toBe("wrap");
      expect(scope.macro(["wrap"])?.name).toBe(lib.includes("macro_rules")?"wrap":undefined);
      expect(statuses()).toEqual(Array(lib.includes("macro_rules")&&lib.includes("fn wrap")?3:2).fill("dependency"));
    }
    const mod=await resolve(source,"pub mod wrap {pub struct Item;}");
    expect(mod.scope.find(["Item"])?.owner.id).toBe("wrap::wrap");
    expect(mod.scope.find(["wrap"])?.kind).toBe("mod");
    expect(mod.statuses()).toEqual(["dependency","dependency"]);
    const type=await resolve(source,"pub struct wrap;");
    expect(type.scope.find(["Item"])).toBeUndefined();
    expect(type.scope.find(["wrap"])?.kind).toBe("struct");
    expect(type.statuses().sort()).toEqual(["dependency","unresolved"]);
    const block=await resolve("fn f(){"+source+"}",macro);
    expect(block.statuses()).toEqual(["dependency","dependency"]);
  }
}));

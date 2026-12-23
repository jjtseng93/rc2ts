import {deriveRegistration} from "./derivation";
import {test,expect} from "bun:test";
import {readFileSync,rmSync,mkdtempSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {moduleIndex} from "../src/modules";
import {localInputModule} from "../src/input-data";
import {rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

test("a receiver supplied by the caller returns data declared in the method module",async()=>{
  const root=resolve("compiler"),dir=mkdtempSync(join(tmpdir(),"rc2ts-query-"));
  const file=join(root,"rustc_middle/src/ty/intrinsic.rs"),rs=readFileSync(file,"utf8");
  try{
    const out=join(dir,"output"),index=moduleIndex(root,out,undefined,await deriveRegistration(dir)),dest=index.target(file);
    const resolver=index.resolver(file,dest,()=>undefined,true);
    const run=(s:string)=>localInputModule(rustTokens(s,true),resolver,"@rc2ts/compat");
    const ts=translate(rs,dest,resolver);
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
    expect(ts).toContain("export type Intrinsic =");
    expect(ts).toContain("let i = self.intrinsic(def_id)");
    expect(ts).toContain('return "Rustc" in i.name && i.name.Rustc === name');
    expect(ts).toContain("/// A Rust intrinsic (common to all backends).");
    expect(ts).toContain("/// Whether the intrinsic can be invoked");
    expect(run(rs)).toBe(ts);
    for(const [old,value] of [
      ["self.intrinsic(def_id)","self.intrinsic(name)"],
      ["self.intrinsic(def_id)","self.intrinsic(def_id, name)"],
      ["self.intrinsic(def_id)","self.unknown(def_id)"],
      ["let Some(i)","let None(i)"],["return false","return name"],
      ["n == name","n == def_id"],["n == name","n.eq(name)"],["n == name","n == name || true"],
      ["i.name,","i.const_stable_indirect,"],["i.name,","i.invalid,"],
      ["Intrinsic::Rustc(n)","Intrinsic::Backend(n)"],["Intrinsic::Rustc(n)","Other::Rustc(n)"],
      ["/// A Rust","Unexpected(bool),\n    /// A Rust"],
      ["#[derive(Copy","#[test]\n#[derive(Copy"],["StableHash};","Missing};"],
      ["matches!","panic!"],["n == name)","n == name); panic!()"],
    ]){
      expect(rs).toContain(old);
      expect(run(rs.replace(old,value)),value).toBeUndefined();
    }
    expect(run(rs)).toBe(ts);
    await Bun.write(dest,ts);
    await index.writePaths(new Map([[file,ts]]));
    const contract=readFileSync(dest.replace("intrinsic.ts","@intrinsic.d.ts"),"utf8");
    expect(contract).toContain('import("./intrinsic").IntrinsicDef | null');
    expect(contract).toContain("export interface TyCtxt");
    expect(contract).toContain("DefId::@input");
    expect(contract).not.toContain("arena:");
    const entry=join(import.meta.dir,"input-data-aot.ts");
    const source=readFileSync(entry,"utf8").replaceAll("../output/","./output/");
    const probeFile=join(dir,"main.ts"),config=join(out,"tsconfig.json");
    await Bun.write(probeFile,source);
    const {probe,causes,log}=buildProbe(dir,probeFile,config);
    expect(causes,log).toBe(0);
    for(const args of [[process.execPath,probeFile],[probe]]){
      const r=Bun.spawnSync(args);
      expect(r.exitCode,r.stderr.toString()).toBe(0);
      expect(r.stdout.toString().trim()).toBe("19");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

const source=`use super::{Registry as Catalog, Handle as Key};

pub enum Status {
    Known(bool),
    Unknown { possible: bool },
}
pub struct Answer {
    pub label: Status,
    pub present: bool,
}

impl Catalog {
    pub fn differs(self, key: Key, expected: bool) -> bool {
        // 空值與 false 必須分開 🐝;
        let Some(entry) = self.lookup(key) else { return false };
        matches!(entry.label, Status::Known(value) if expected != value)
    }
    pub fn missing(self, key: Key) -> bool {
        let Some(row) = self.lookup(key) else { return true };
        !matches!(row.label, Status::Known(_))
    }
}`;
const provider=`pub mod service;
pub struct Handle;
pub struct Other;
pub trait Select<A> {fn select(self) -> A;}
impl<A> Select<A> for A {fn select(self) -> A {self}}
#[derive(Clone, Copy)]
pub struct Registry;
impl Registry {
    pub fn lookup(self, key: impl Select<Handle>) -> Option<service::Answer> { None }
}`;

test("renamed declarations, reflexive bounds, inverted guards and real None paths",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-lookup-")),root=join(dir,"compiler");
  try{
    const base=join(root,"table"),file=join(base,"src/service.rs"),out=join(dir,"output");
    await Bun.write(join(base,"Cargo.toml"),'[package]\nname="table"\nversion="0.1.0"\nedition="2021"\n');
    await Bun.write(file,source);
    const run=async(lib:string)=>{
      await Bun.write(join(base,"src/lib.rs"),lib);
      const index=moduleIndex(root,out),dest=index.target(file),resolver=index.resolver(file,dest,()=>undefined,true);
      return localInputModule(rustTokens(source,true),resolver,"@rc2ts/compat");
    };
    const ts=(await run(provider))!;
    expect(ts).toContain("return \"Known\" in entry.label && expected !== entry.label.Known");
    expect(ts).toContain("// 空值與 false 必須分開 🐝;");
    expect(ts).toContain('return !("Known" in row.label)');
    const entry=join(out,"service.ts");
    await Bun.write(entry,ts);
    const {differs,missing}=await import(entry);
    const lookup=(label?:object)=>({lookup(){return label?{label,present:true}:null;}});
    expect(differs(lookup({Known:false}),{},true)).toBe(true);
    expect(differs(lookup({Unknown:{possible:false}}),{},true)).toBe(false);
    expect(differs(lookup(),{},true)).toBe(false);
    expect(missing(lookup({Known:false}),{})).toBe(false);
    expect(missing(lookup({Unknown:{possible:true}}),{})).toBe(true);
    expect(missing(lookup(),{})).toBe(true);
    for(const [old,value] of [
      ["impl Select<Handle>","impl Select<Other>"],
      ["Select<A> for A","Select<A> for Other"],
      ["impl<A> Select<A>","impl<A: Clone> Select<A>"],
      ["pub fn lookup","pub fn search"],
      ["#[derive(Clone, Copy)]","#[derive(Clone)]"],
      ["Option<service::Answer>","service::Answer"],
    ])expect(await run(provider.replace(old,value)),value).toBeUndefined();
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test("a type-only enum retains the named Rust reexport when the provider becomes available",()=>{
  const root=resolve(import.meta.dir,"../output"),read=(name:string)=>readFileSync(join(root,name),"utf8");
  const caller=read("rustc_codegen_ssa/src/traits/misc.ts");
  expect(caller).toContain('import type { Instance, Intrinsic, Ty } from "types/rustc_middle/ty"');
  expect(caller).toContain("name: Intrinsic");
  expect(caller).not.toContain("typeof Intrinsic");
  const source="rustc_middle::ty::intrinsic::Intrinsic";
  expect(read("@deps/compiler/types/rustc_middle/ty.exports.d.ts")).toContain('export type { Intrinsic } from "'+source+'"');
  const paths=JSON.parse(read("tsconfig.json")).compilerOptions.paths;
  expect(paths[source]).toEqual(["./rustc_middle/src/ty/intrinsic.ts"]);
  expect(read(paths[source][0])).toContain('return "Rustc" in i.name && i.name.Rustc === name');
  expect(read("rustc_codegen_ssa/src/traits/type_.ts")).toContain("MiscCodegenMethods");
});

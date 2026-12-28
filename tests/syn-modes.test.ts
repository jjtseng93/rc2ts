import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {deriveStructure} from "../src/derive-structure";
import {Data,DeriveInput,Structure,Variant} from "../src/host-syn";
import {rustTokens} from "../src/rust";
import {stable_hash_derive,stable_hash_no_context_derive} from "../output/rustc_macros/src/stable_hash";
import {buildProbe} from "./native-audit";

const compact=(s:string)=>rustTokens(s).join("");
test("nested attributes choose a projection and stable hash bounds apply to the intended type",()=>{
  const sample="enum List<I>{Entry{#[stable_hash(project(資料,unused))]item:I::Item,#[stable_hash(ignore)]counter:usize,len:u8},End}";
  const regular=compact(stable_hash_derive(deriveStructure(sample)));
  const contextual=compact(stable_hash_no_context_derive(deriveStructure(sample)));
  expect(regular).toContain("whereI:::rustc_data_structures::stable_hash::StableHash");
  expect(contextual).toContain("whereI::Item:::rustc_data_structures::stable_hash::StableHash");
  for(const output of [regular,contextual]){
    expect(output).toContain("#[inline]fnstable_hash");
    expect(output).toContain("(&__binding_0.資料).stable_hash(");
    expect(output).not.toContain(".unused");
    expect(output).not.toContain("__binding_1.stable_hash");
    expect(output).toContain("__binding_2.stable_hash");
    expect(output).toContain("List::End=>1u8.stable_hash");
  }
  const filtered=compact(stable_hash_derive(deriveStructure("struct A(#[stable_hash(ignore,project(x))] u8);")));
  expect(filtered).not.toContain(".stable_hash(");
  for(const attr of ["unknown","project()",""]){
    expect(()=>stable_hash_derive(deriveStructure("struct X(#[stable_hash("+attr+")] u8);"))).toThrow("error parsing stable_hash");
  }
  expect(()=>stable_hash_derive(deriveStructure("union U{a:u64}"))).toThrow("cannot derive on union");
});
test("stable discriminants use syntax order even with explicit tags, including the u8 upper bound",()=>{
  const explicit=compact(stable_hash_derive(deriveStructure("enum E { X=9, Y=3 }")));
  expect(explicit).toContain("E::X=>0u8.stable_hash");
  expect(explicit).toContain("E::Y=>1u8.stable_hash");
  expect(compact(stable_hash_derive(deriveStructure("enum E{}"))).match(/match\*self/g)?.length).toBe(1);
  for(const n of [1,256,257]){
    const data=Array.from({length:n},(_,i)=>new Variant("V"+i,"Unit"));
    const text=compact(stable_hash_derive(new Structure(new DeriveInput("Large",Data.Enum,data))));
    expect(text).toContain("Large::V"+(n-1)+"=>"+(n-1)+(n<257?"u8":"u16")+".stable_hash");
  }
  const many=Array.from({length:65537},(_,i)=>new Variant("V"+i,"Unit"));
  expect(()=>stable_hash_derive(new Structure(new DeriveInput("TooMany",Data.Enum,many)))).toThrow("was: 65537");
});
test("mode dispatch, projection and two integer ranges run together with zero AOT causes",()=>{
  const root=resolve(import.meta.dir,".."),dir=mkdtempSync(join(tmpdir(),"syn-modes-"));
  try{
    const path="tests/syn-modes-aot.ts";
    const {probe,causes,log}=buildProbe(dir,path);
    expect(causes,log).toBe(0);
    const jit=Bun.spawnSync([process.execPath,path],{cwd:root});
    const native=Bun.spawnSync([probe],{cwd:root});
    expect(jit.exitCode,jit.stderr.toString()).toBe(0);
    expect(native.exitCode,native.stderr.toString()).toBe(0);
    expect(compact(jit.stdout.toString())).toContain("256u16.stable_hash");
    expect(compact(jit.stdout.toString())).toContain("__binding_0.資料");
    expect(native.stdout.toString()).toBe(jit.stdout.toString());
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

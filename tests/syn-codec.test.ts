import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {deriveStructure} from "../src/derive-structure";
import {rustTokens} from "../src/rust";
import {
  type_decodable_derive,blob_decodable_derive,lazy_decodable_derive,decodable_derive,decodable_nocontext_derive,
  type_encodable_derive,meta_encodable_derive,encodable_derive,encodable_nocontext_derive,
} from "../output/rustc_macros/src/serialize";
import {buildProbe} from "./native-audit";

const compact=(s:string)=>rustTokens(s).join("");
const sample="enum Item<'tcx,T>{Named{類別:&'tcx T,n:usize},Tuple(Box<T>),Empty}";
test("codec bounds follow binding styles and the declared lifetime",()=>{
  const structure=deriveStructure("// 🦀\n"+sample);
  const field=structure.ast().variants[0].fields[0];
  expect(field.nameSpan?.start).toBe(Buffer.byteLength("// 🦀\n"+sample.split("類別")[0]));
  expect(field.nameSpan!.end-field.nameSpan!.start).toBe(6);
  expect(field.typeSpan.end-field.typeSpan.start).toBe(7);
  const tuple=structure.ast().variants[1].fields[0];
  expect(tuple.nameSpan).toBeNull();
  expect(tuple.typeSpan.end-tuple.typeSpan.start).toBe(6);
  const decode=compact(type_decodable_derive(structure));
  expect(decode).toContain("impl<'tcx,T,__D:::rustc_middle::ty::codec::TyDecoder<'tcx>>");
  expect(decode).toContain("where&'tcxT:::rustc_serialize::Decodable<__D>,Box<T>:::rustc_serialize::Decodable<__D>");
  expect(decode).toContain("0usize=>{Item::Named{類別:::rustc_middle::ty::codec::RefDecodable::decode(__decoder),");
  expect(decode).toContain("1usize=>{Item::Tuple(::rustc_serialize::Decodable::decode(__decoder),)}");
  expect(decode).toContain("2usize=>{Item::Empty}");
  expect(decode).toContain("expected 0..3, actual {}");
  const encode=compact(type_encodable_derive(deriveStructure(sample)));
  expect(encode).toContain("Item::Named{類別:__binding_0,n:ref__binding_1,}");
  expect(encode.match(/match\*self/g)?.length).toBe(2);
  expect(encode).toContain("::rustc_serialize::Encoder::emit_u8(__encoder,discasu8)");
  expect(encode.match(/::encode\(/g)?.length).toBe(3);
  expect(compact(meta_encodable_derive(deriveStructure("struct Seq<T>(Vec<T>);")))).toContain("#![allow(unreachable_code)]");
  expect(compact(encodable_derive(deriveStructure("struct Seq<T>(Vec<T>);")))).toContain("whereT:::rustc_serialize::Encodable<__E>");
  expect(compact(encodable_nocontext_derive(deriveStructure("struct Seq<T>(Vec<T>);")))).toContain("whereVec<T>:::rustc_serialize::Encodable<__E>");
  expect(compact(blob_decodable_derive(deriveStructure(sample)))).toContain("__D:::rustc_span::BlobDecoder");
  expect(compact(lazy_decodable_derive(deriveStructure(sample)))).toContain("__D:LazyDecoder");
  expect(compact(decodable_nocontext_derive(deriveStructure(sample)))).toContain("__D:::rustc_serialize::Decoder");
});
test("unit, empty, tag width boundary and invalid unions",()=>{
  expect(decodable_derive(deriveStructure("enum Void{}"))).toContain("has no variants to decode");
  expect(compact(encodable_derive(deriveStructure("enum One{A}")))).not.toContain("match");
  expect(compact(decodable_derive(deriveStructure("struct Foo;")))).toContain("->Self{Foo}");
  for(const n of [2,254,255,256]){
    const s="enum Fieldless{"+Array.from({length:n},(_,i)=>"V"+i).join(",")+"}";
    const a=compact(encodable_derive(deriveStructure(s))),b=compact(decodable_derive(deriveStructure(s)));
    expect(a.match(/match\*self/g)?.length).toBe(1);
    expect(a).toContain(n<255?"emit_u8":"emit_usize");
    expect(b).toContain(n<255?"read_u8":"read_usize");
    expect(b).toContain((n-1)+"usize=>{Fieldless::V"+(n-1)+"}");
  }
  for(const f of [decodable_derive,encodable_derive])
    expect(()=>f(deriveStructure("union Union{a:u8}"))).toThrow("cannot derive on union");
});
test("the nine codec handlers generate identical Rust tokens in JIT and native AOT",()=>{
  const root=resolve(import.meta.dir,".."),dir=mkdtempSync(join(tmpdir(),"syn-codec-"));
  try{
    const path="tests/syn-codec-aot.ts";
    const {probe,causes,log}=buildProbe(dir,path);
    expect(causes,log).toBe(0);
    const jit=Bun.spawnSync([process.execPath,path],{cwd:root});
    const native=Bun.spawnSync([probe],{cwd:root});
    expect(jit.exitCode,jit.stderr.toString()).toBe(0);
    expect(native.exitCode,native.stderr.toString()).toBe(0);
    const ts=jit.stdout.toString();
    expect(ts).toContain("RefDecodable");
    expect(ts).toContain("emit_usize");
    expect(native.stdout.toString()).toBe(ts);
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

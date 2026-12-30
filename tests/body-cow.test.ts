import {expect,test} from "bun:test";
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {Cow,ByteCow} from "../src/std-cow-values";
import {auditProbe,buildProbe} from "./native-audit";

function fixture(dir:string,source:string,arch="arm64",os="linux"){
  const base=join(dir,"sample"),src=join(base,"src"),out=join(dir,"out",arch);
  mkdirSync(src,{recursive:true});
  writeFileSync(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
  const file=join(src,"lib.rs");
  writeFileSync(file,source);
  const idx=moduleIndex(base,out,hostCfg(arch,os)),target=idx.target(file);
  const resolver=idx.resolver(file,target,()=>undefined,true);
  const ts=bodyModule(rustTokens(source,true),resolver.recordIndex!(),resolver);
  return {idx,out,file,target,ts};
}
test("Cow preserves tags, shares borrowed bytes and copies only when ownership requires it",()=>{
  const bytes=[1,2,3],borrowed=ByteCow.Borrowed(bytes),owned=ByteCow.Owned(bytes);
  expect(borrowed.as_ref()).toBe(bytes);
  expect(borrowed.clone().as_ref()).toBe(bytes);
  expect(borrowed.tag).toBe("Borrowed");
  const copy=borrowed.into_owned();
  copy.push(4);
  expect(bytes).toEqual([1,2,3]);
  expect(owned.tag).toBe("Owned");
  expect(owned.as_ref()).toBe(bytes);
  const clone=owned.clone();
  expect(clone.as_ref()).not.toBe(bytes);
  expect(clone.as_ref()).toEqual(bytes);
  expect(owned.into_owned()).toBe(bytes);
  expect(Cow.Borrowed("🦀").len()).toBe(4);
  expect(Cow.Owned("text").tag).toBe("Owned");
});
test("Cow resolution checks the canonical definition, constructor, borrow mode and match arms",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-cow-types-"));
  try{
    const imports="use std::borrow::Cow;";
    for(const code of [
      "fn bad(s:&str)->Cow<'_,str>{Cow::Owned(s)}",
      "fn bad(s:&str)->Cow<'_,str>{Cow::Borrowed(s.to_owned())}",
      "fn bad(s:&str)->Cow<'_,[u8]>{Cow::Borrowed(s)}",
      "fn bad(s:&[u16])->Cow<'_,[u8]>{Cow::from(s)}",
      "fn bad(s:&[u16])->Cow<'_,[u16]>{Cow::Borrowed(s)}",
      "fn bad(s:&Cow<'_,str>)->String{s.into_owned()}",
      "fn bad(s:&Cow<'_,[u8]>)->Vec<u8>{s.into_owned()}",
      "fn bad(s:&str)->Cow<'_,str>{Cow::<[u8]>::Borrowed(s)}",
      "fn bad(s:&str)->Cow<'_,str>{Cow::from(s,s)}",
      "fn bad(s:Cow<'_,str>)->bool{match s{Cow::Owned(_)=>true}}",
      "fn bad(s:Cow<'_,str>)->bool{match s{Cow::Borrowed(_,_)=>true,_=>false}}",
      "fn bad(s:Cow<'_,str>)->bool{match s{Cow::Unknown(_)=>true,_=>false}}",
      "fn bad(mut s:Cow<'_,str>){s.to_mut().push_str(\"x\");}",
    ])expect(()=>fixture(dir,imports+code),code).toThrow();
    expect(fixture(dir,"struct Cow(bool); fn ok(s:&Cow)->bool{s.0}").ts).not.toContain("@rc2ts/cow-values");
    const alias=fixture(dir,`
use std::borrow::Cow as Text;
fn input(s:&str)->Text<'_,str>{ Text::<str>::Borrowed(s) }
fn deref<'a>(s:&'a Text<'_,str>)->&'a str{ s }
fn indirect(s:Text<'_,str>)->String{ (&*s).to_owned() }
fn optional<'a>(s:&'a Option<Text<'_,str>>)->Option<&'a str>{ s.as_deref() }
`).ts;
    expect(alias).toContain("Cow as Text");
    expect(alias).toContain("Text.Borrowed(s)");
    expect(alias).toContain("s?.as_ref() ?? null");
    const direct=fixture(dir,imports+"use std::borrow::Cow::{Borrowed,Owned}; fn input(s:&str)->Cow<'_,str>{Borrowed(s)}").ts;
    expect(direct).toContain("Cow.Borrowed(s)");
  }finally{rmSync(dir,{recursive:true,force:true});}
});
const source=`
use std::borrow::Cow;
use std::path::Path;

pub fn borrowed(s:&str) -> Cow<'_,str> { Cow::Borrowed(s) }
pub fn owned(s:String) -> Cow<'static,str> { Cow::Owned(s) }
pub fn schema_name() -> std::borrow::Cow<'static, str> { "Endian".into() }
pub fn from_str(s:&str) -> Cow<'_,str> { Cow::from(s) }
pub fn text(s:Cow<'_,str>) -> String { s.into_owned() }
pub fn label(s:&Cow<'_,str>) -> String { format!("field {s}") }
pub fn is_borrowed(s:&Cow<'_,str>) -> bool {
    match s { Cow::Borrowed(_) => true, Cow::Owned(_) => false }
}
pub fn reborrow<'a>(s:&'a Cow<'_,str>) -> &'a str { s.as_ref() }
pub fn lens(s:&Cow<'_,str>) -> usize { s.len() }
pub fn copy<'a>(s:&Cow<'a,str>) -> Cow<'a,str> { s.clone() }
pub fn file_name(s:&Path) -> Cow<'_,str> { s.to_string_lossy() }
pub fn byte_ref(s:&[u8]) -> Cow<'_,[u8]> { Cow::Borrowed(s) }
pub fn byte_val(s:Vec<u8>) -> Cow<'static,[u8]> { Cow::Owned(s) }
pub fn materialize(s:Cow<'_,[u8]>) -> Vec<u8> { s.into_owned() }
pub fn first(s:&Cow<'_,[u8]>) -> u8 { s[0] }
pub fn destructure(s:Cow<'_,str>) -> String {
    match s {
        Cow::Borrowed(raw) => raw.to_owned(),
        Cow::Owned(raw) => raw,
    }
}
`;
const runner=`
import {Path} from "@rc2ts/path-values";
import {borrowed,owned,schema_name,from_str,text,label,is_borrowed,reborrow,lens,copy,file_name,byte_ref,byte_val,materialize,first,destructure} from "./lib";
const a=borrowed("🦀"),b=owned("owned"),c=from_str("text");
console.log(text(a),label(b),is_borrowed(a),is_borrowed(b),lens(a),reborrow(copy(c)),schema_name().as_ref(),file_name(Path.new("d")).as_ref());
const x=[1,2,3],y=[4,5,6];
const r=byte_ref(x),m=byte_val(y);
console.log(r.as_ref()===x,materialize(r)===x,materialize(m)===y,first(r),destructure(a),destructure(b));
`;
test("borrowed text and bytes survive branch selection, dereference and ownership transfer in JIT and native",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-cow-native-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {idx,out,file,target,ts}=fixture(dir,source,arch);
      expect(ts).toContain("switch (s.tag)");
      expect(ts).toContain("ByteCow.Borrowed(s)");
      expect(ts).toContain("ByteCow.Owned(s)");
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[file,ts]]));
      const config=join(out,"tsconfig.json"),entry=join(out,"src/main.ts");
      await Bun.write(entry,runner);
      const audit=auditProbe(dir,target,config);
      expect(audit.causes,audit.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,entry,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("🦀 field owned true false 4 text Endian d\ntrue false true 1 🦀 owned\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

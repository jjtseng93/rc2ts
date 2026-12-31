import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import type {Use} from "../src/use";

const decls=`pub struct Words {pub head:u128,pub rest:u128}
pub struct Entry<'s,'a,T> {pub owner:&'s T,pub data:&'a str}
pub mod nested {pub struct Address<'a> {pub bytes:&'a str}}`;
const imports=`use crate::defs::{Words,Entry,nested::Address};`;
const u:Use={path:["crate","defs","Words"],local:"Words",glob:false,vis:""};
const header='import { u128 } from "@rc2ts/compat/range";';
const words=header+"export class Words{constructor(public head:u128,public rest:u128){}}";
async function sample(dir:string,arch:string){
  const root=join(dir,"input"),file=join(root,"src/site.rs"),defs=join(root,"src/defs.rs");
  await Bun.write(join(root,"Cargo.toml"),'[package]\nname="records"\nedition="2024"\n');
  await Bun.write(join(root,"src/lib.rs"),"pub mod defs; pub mod site;");
  await Bun.write(defs,decls);
  await Bun.write(file,imports);
  const index=moduleIndex(root,join(dir,"out",arch),hostCfg(arch,"linux"));
  return (code?:string)=>index.resolver(file,index.target(file),dep=>dep===defs?code:undefined,true);
}

test("integer shorthand patterns accept a verified concrete constructor in place of a forward input",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-integer-provider-"));
  try{
    for(const arch of ["arm64","x64"]){
      const load=await sample(dir,arch);
      const check=(ts?:string,keys=["rest","head"])=>load(ts).integerPattern!(u,keys);
      expect(check()).toBe(true);
      expect(check(words)).toBe(true);
      for(const bad of [
        words.replace("public rest","private rest"),
        words.replace("rest:u128","rest:bigint"),
        words.replace("u128 }","i128 as u128 }"),
        words.replace("rest:u128","missing:u128"),
        words.replace("range","fake"),
        words.replace("public head:u128,public rest:u128","public rest:u128,public head:u128"),
        words.replace("export class","class"),words.replace(header,""),"// "+words,
      ])expect(check(bad),bad).toBe(false);
      expect(check(words,["rest"])).toBe(false);
      expect(check(words,["rest","rest"])).toBe(false);
    }
  }finally{rmSync(dir,{force:true,recursive:true});}
});

test("imported struct lifetime slots follow real class, record and inline namespace exports",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-struct-params-"));
  try{
    for(const arch of ["arm64","x64"]){
      const load=await sample(dir,arch);
      const check=(ts:string)=>load(ts).regionType!("Entry",[],["x","y"],1);
      for(const good of [
        "export class Entry<s,a,T>{}",
        "export type Entry<$s, $a, T> = { owner:T, data:string };",
        "export interface Entry<$s, $a, T> {owner:T; data:string}",
      ])expect(check(good)).toEqual({regions:2,types:1});
      for(const bad of [
        "export class Entry<a,s,T>{}", "export class Entry<s,T,a>{}", "export class Entry<s,T>{}",
        "export type Entry<s,a,T> = string;", "export interface Entry<s,a,T,U>{}",
        "export namespace nested {export class Entry<s,a,T>{}}",
        "interface Entry<$s, $a, T> {}", "// export class Entry<s,a,T>{}",
        "export declare class Entry<s,a,T>{}", "export type Entry<s,a,T> = { x:T };export class Entry<s,a,T>{}",
      ])expect(()=>check(bad),bad).toThrow("結構生命週期");
      const nested=(ts:string)=>load(ts).regionType!("Address",[],["x"],0);
      expect(nested("export namespace nested { export interface Address<$a> {} }")).toEqual({regions:1,types:0});
      for(const bad of [
        "export interface Address<$a> {}",
        "namespace nested { export interface Address<$a> {} }",
        "export namespace wrong { export interface Address<$a> {} }",
      ])expect(()=>nested(bad),bad).toThrow("結構生命週期");
    }
  }finally{rmSync(dir,{force:true,recursive:true});}
});

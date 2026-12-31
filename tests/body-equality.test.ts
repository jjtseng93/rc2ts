import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {auditProbe,buildProbe} from "./native-audit";
import {standardFixture} from "./body-standard-fixture";

const inputs=`#[repr(transparent)]
#[derive(PartialEq)]
pub struct Owner(pub u32);
#[derive(PartialEq)]
#[repr(C)]
pub struct Entry { pub owner:Owner, pub name:String, pub count:Option<u32> }
pub struct Source {}
impl Source {pub fn next(&mut self)->Option<Entry>{None}}
`;
const source=`use crate::inputs::{Source,Entry};
#[derive(PartialEq)]
pub struct Pair<T>{pub left:T,pub right:T}
pub fn same_count(left:Option<u32>,right:Option<u32>)->bool { left==right }
pub fn changed(left:&Entry,right:&Entry)->bool { left!=right }
pub fn equal_pairs(left:&Pair<u32>,right:&Pair<u32>)->bool { left==right }
pub fn repeated(source:&mut Source)->bool { source.next()==source.next() }
pub fn same_label(left:Option<&str>,right:Option<&str>)->bool { left==right }
pub fn matches(a:&[i32],b:&[i32])->bool { a==b }
pub fn same_position(a:(u32,u32),b:(u32,u32))->bool {a==b}
`;
test("PartialEq follows derived fields, option payloads and single evaluation of mutable operands",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-equality-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {ts,out,main,target,cfg}=await standardFixture(dir,source,arch,{inputs});
      expect(ts).toContain("left === right");
      expect(ts).toContain("left.eq(right");
      expect(ts.match(/source\.next\(\)/g)).toHaveLength(2);
      await Bun.write(main,`import {same_count,changed,Pair,equal_pairs,repeated,same_label,matches,same_position} from "./src/subject";
const a={owner:{_0:1},name:"字🦀",count:null};
const b={owner:{_0:1},name:"字🦀",count:null};
const c={owner:{_0:1},name:"字🦀",count:0};
const d={owner:{_0:2},name:"字🦀",count:0};
const e={owner:{_0:2},name:"🔎",count:0};
const queue=[a,b,c,d,null,a,null,null],source={next(){return queue.shift()??null;}};
console.log(same_count(null,null),same_count(0,null),same_count(0,0),same_count(1,0));
console.log(changed(a,b),changed(b,c),changed(c,d),changed(d,e));
console.log(repeated(source),repeated(source),repeated(source),repeated(source),queue.length);
console.log(same_label(null,null),same_label(null,""),same_label("🦀","🦀"),same_label("é","e\u0301"));
const left=new Pair({left:3,right:4}),right=new Pair({left:3,right:4});
console.log(equal_pairs(left,right),same_position([1,2],[2,1]));
console.log(matches([],[]),matches([1],[]),matches([2,3],[2,3]),matches([4,3],[4,2]));
`);
      const typed=Bun.spawnSync([process.execPath,"check","--no-script","--strict","--no-follow-imports",target,main],{cwd:out});
      expect(typed.exitCode,typed.stdout.toString()+typed.stderr.toString()).toBe(0);
      const module=auditProbe(dir,target,cfg),mixed=buildProbe(dir,main,cfg);
      expect(module.causes,module.log).toBe(0);
      expect(mixed.causes,mixed.log).toBe(0);
      for(const cmd of [[process.execPath,main],[mixed.probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString().trimEnd().split("\n")).toEqual([
          "true false true false","false true true true","true false false true 0",
          "true false true false","true false","true false true false",
        ]);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90_000);

test("opaque derived inputs require the owner's comparison and never expose private fields",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-opaque-equality-"));
  try{
    const opaque=`#[derive(PartialEq)]
pub struct Key<'a>(&'a str);
`;
    const body=`use crate::inputs::Key;
pub fn same_key<'a>(left:&Key<'a>,right:&Key<'a>)->bool { left==right }
pub fn different<'a>(left:Option<Key<'a>>,right:Option<Key<'a>>)->bool { left!=right }
`;
    const {ts,out,main,target,cfg}=await standardFixture(dir,body,"arm64",{inputs:opaque});
    const view=await Bun.file(join(out,"src/@subject.d.ts")).text();
    expect(view).toContain("eq(other: this): boolean;");
    expect(view).not.toContain("_0");
    expect(ts).toContain("return left.eq(right);");
    await Bun.write(main,`import {same_key,different} from "./src/subject";
let calls=0;
class SymbolKey {
    constructor(private readonly name:string){}
    eq(other:this){calls++;return this.name===other.name;}
}
const x=new SymbolKey("字"),y=new SymbolKey("字"),z=new SymbolKey("🦀");
console.log(same_key(x,y),different(x,z),different(null,x),different(y,null),different(null,null),calls);
`);
    const typed=Bun.spawnSync([process.execPath,"check","--no-script","--strict","--no-follow-imports",target,main],{cwd:out});
    expect(typed.exitCode,typed.stdout.toString()+typed.stderr.toString()).toBe(0);
    const module=auditProbe(dir,target,cfg),mixed=buildProbe(dir,main,cfg);
    expect(module.causes,module.log).toBe(0);
    expect(mixed.causes,mixed.log).toBe(0);
    for(const cmd of [[process.execPath,main],[mixed.probe]]){
      const run=Bun.spawnSync(cmd,{cwd:out});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString().trimEnd()).toBe("true true true true false 2");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("nullable and nested equality require the same types and an actual PartialEq implementation",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-equality-invalid-"));
  try{
    for(const [body,defs] of [
      [source,inputs.replace("#[derive(PartialEq)]","")],
      [source,inputs.replace("pub name:String","name:String,eq:u32")],
      [source,inputs.replace("pub name:String","name:String")+"impl Entry{pub fn eq(&self)->bool{false}}"],
      [source,inputs.replace("#[derive(PartialEq)]","#[derive(Eq)]")],
      [source,inputs.replace("count:Option<u32>","count:Option<Option<u32>>")],
      [source.replace("right:Option<u32>","right:Option<bool>"),inputs],
      [source.replace("right:&Entry","right:Entry"),inputs],
      [source.replace("#[derive(PartialEq)]",""),inputs],
      ["pub fn compare<T>(x:Option<T>,y:Option<T>)->bool{x==y}",""],
    ])await expect(standardFixture(dir,body,"arm64",{inputs:defs})).rejects.toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {standardFixture} from "./body-standard-fixture";
import {indexRef} from "../src/compat";
import {auditProbe,buildProbe} from "./native-audit";

const ops=`pub const trait Index<Idx: ?Sized>{
    type Output: ?Sized;
    fn index(&self, at:Idx)->&Self::Output;
}`;
const original=`
use std::ops::Index as Read;
pub struct Pair<T>(pub T,pub T);
pub struct Item { pub id:u32 }
impl<T> Read<bool> for Pair<T> {
    type Output=T;
    fn index(&self, second:bool)->&Self::Output{
        if second {&self.1} else {&self.0}
    }
}`;
const source=`use crate::inputs::{Pair,Item};
pub fn read(pair:&Pair<Item>,right:bool)->u32{
    let item=&pair[right];
    item.id
}
pub fn number(pair:&Pair<u32>,right:bool)->u32 { pair[right] }
pub fn twice(pair:&Pair<Item>,right:bool)->u32{
    pair[right].id + pair[!right].id
}`;

test("a borrowed Index result keeps object identity, rejects scalar and null slots",()=>{
  const original={id:7};
  expect(indexRef(original)).toBe(original);
  for(const other of [null,0,42,"",undefined])expect(()=>indexRef(other as unknown as object)).toThrow(TypeError);
});

test("input Index checks the generic result before publishing a single borrowed read",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-input-index-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {ts,out,target,cfg,main}=await standardFixture(dir,source,arch,{inputs:original,modules:{ops}});
      expect(ts).toContain("pair.index(right)");
      const declarations=await Bun.file(join(out,"src/@subject.d.ts")).text();
      expect(declarations).toContain("index(x0: bool): T;");
      await Bun.write(main,`
import {read,twice,number} from "./src/subject";
let order="";
class Pair<T>{
  constructor(readonly a:T,readonly b:T){}
  index(right:boolean){order+=right?"R":"L";return right?this.b:this.a;}
}
const pair=new Pair({id:5},{id:7});
console.log(read(pair,false),twice(pair,true),number(new Pair(30,42),true),order);`);
      const audit=auditProbe(dir,target,cfg);
      expect(audit.causes,audit.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const command of [[process.execPath,main],[probe]]){
        const result=Bun.spawnSync(command,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe("5 12 42 LRLR\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);

test("input Index rejects impostors, incompatible signatures, conflicting methods, moves and writes",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-input-index-invalid-"));
  try{
    const run=(inputs:string,rs=source,lib=ops)=>standardFixture(dir,rs,"arm64",{inputs,modules:{ops:lib}});
    for(const inputs of [
      original.replace("use std::ops::Index as Read;","trait Read<T>{}"),
      original.replace("&Self::Output","&u32"),
      original.replace("&self","&mut self"),
      original.replace("second:bool","second:u32"),
      original.replace("type Output=T;",""),
      original.replace("Read<bool>","Read<u32>"),
      original+"impl<T> Pair<T>{pub fn index(&self,x:bool)->&T{&self.0}}",
      original+original.slice(original.indexOf("impl<T>")),
    ])await expect(run(inputs)).rejects.toThrow(SyntaxError);
    await expect(run(original,source,ops.replace("at:Idx","at:usize"))).rejects.toThrow(SyntaxError);
    await expect(run(original,source,ops.replace("at:Idx","1:Idx"))).rejects.toThrow(SyntaxError);
    await expect(run(original,source+"pub fn take(pair:&Pair<Item>)->Item{pair[true]}")).rejects.toThrow(SyntaxError);
    await expect(run(original,source+"pub fn set(pair:&mut Pair<u32>){pair[true]=3;}")).rejects.toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

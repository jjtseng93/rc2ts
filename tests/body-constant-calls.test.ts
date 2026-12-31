import {expect,test} from "bun:test";
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";

const layout=`
#[derive(Clone,Copy)]
pub struct Bits(pub u32);
impl Bits {
    pub const HIGH:Self=Self::top(30);
    pub const MID:Self=Self::HIGH.below(12);
    pub const LOW:Self=Self::MID.below(18);
    pub const WIDTH:u32=Self::MID.width();
    pub const fn width(self)->u32 { self.0 }
    pub const fn top(start:u32)->Self { Self(start) }
    pub const fn below(self,n:u32)->Self { Self(self.0-n) }
    pub const fn check(self,n:u32){ assert!(self.0==n); }
    pub const fn checked(start:u32)->Option<Bits>{
        if start<32 {Some(Bits(start))}else{None}
    }
}
const _:()=Bits::LOW.check(0);
const _:()=Bits::HIGH.check(30);
pub const FIRST:Bits=Bits::checked(13).unwrap();
const fn scaled(n:u32)->u32 { n*2 }
pub const SIZE:u32=scaled(Bits::WIDTH);
pub fn increment()->Bits{
    let mut bits=FIRST;
    bits.0+=1;
    bits
}`;

function emit(dir:string,rs:string,arch="arm64"){
  const root=join(dir,"root"),out=join(dir,arch),file=join(root,"lib.rs");
  mkdirSync(root,{recursive:true});
  writeFileSync(join(root,"Cargo.toml"),'[package]\nname="layout"\nedition="2024"\n[lib]\npath="lib.rs"\n');
  writeFileSync(file,rs);
  const index=moduleIndex(root,out,hostCfg(arch,"linux")),dest=index.target(file);
  const resolve=index.resolver(file,dest,()=>undefined,true);
  const ts=bodyModule(rustTokens(rs,true),resolve.recordIndex!(),resolve);
  return {ts,index,dest,file,out};
}

test("associated const chains, Option and anonymous checks retain source calls and Copy values",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-constant-calls-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {ts,dest,file,index,out}=emit(dir,layout,arch);
      expect(ts).toContain("Bits.HIGH.below(12)");
      expect(ts).toContain("Bits.LOW.check(0);");
      expect(ts).toContain("scaled(Bits.WIDTH)");
      await Bun.write(dest,ts);
      await index.writePaths(new Map([[file,ts]]));
      const config=join(out,"tsconfig.json"),entry=join(out,"main.ts");
      await Bun.write(entry,`
import {Bits,FIRST,SIZE,increment} from "./lib";
const a=Bits.MID,b=Bits.MID;
a._0++;
console.log(Bits.HIGH._0,b._0,Bits.LOW._0,SIZE,increment()._0,increment()._0,FIRST._0);`);
      const audit=auditProbe(dir,dest,config);
      expect(audit.causes,audit.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,entry,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("30 18 0 36 14 14 13\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);

test("do not make non-const calls, recurse, or read later classes during initialization",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-constant-invalid-"));
  try{
    for(const [rs,why] of [
      [layout.replace("const fn below","fn below"),"const call"],
      [layout.replace("Self::top(30)","Self::MID"),"recursive const"],
      [layout.replace("self.0-n","self.below(n).0"),"recursive const"],
      [layout.replace("n*2","unsafe_value(n)")+"fn unsafe_value(n:u32)->u32 {n}","const call"],
      [layout.replace("const fn scaled","fn scaled"),"const call"],
      [layout.replace("const _:()=Bits::LOW.check(0);","const _:u32=1;"),"anonymous unit"],
      ["pub const COUNT:u32=read(); const fn read()->u32 { Mask::SIZE } struct Mask;impl Mask{ const SIZE:u32=10; }","before initialization"],
      ["pub const COUNT:u32=read(); const fn read()->u32 { println!(\"x\"); 1 }","constant macro"],
      ["pub const COUNT:u32=read(); const fn read()->u32 { read() }","recursive const"]
    ])expect(()=>emit(dir,rs)).toThrow(why);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

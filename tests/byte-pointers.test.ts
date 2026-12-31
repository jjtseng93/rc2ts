import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {moduleIndex} from "../src/modules";
import {rustTokens,hostCfg} from "../src/rust";
import {fileSimilarity} from "../src/similarity-review";
import {bytePointers} from "../src/byte-pointers";
import {Pmut} from "../src/std-ptr";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";

const root=resolve(import.meta.dir,"../compiler");
const folder="rustc_codegen_gcc/tests/no_builtins";
const transfer=`#![no_std]
#![crate_type="lib"]
// 從來源讀取一個位元組 🦀
pub unsafe fn transfer(a:*mut u8,mut b:*mut u8,n:usize){
    let stop=b.add(n);
    while b<stop{
        *b=*a;
        b=b.add(1);
    }
}`;

test("checked byte views preserve relative positions, aliasing and the one-past rule",()=>{
  const buffer=new Uint8Array([0,1,2,3,4]);
  const a=new Pmut(buffer.subarray(1,4)),b=a.add(1),c=new Pmut(buffer,2);
  expect(a.i).toBe(0);
  expect(a.v).toBe(1);
  b.v=250;
  expect(c.v).toBe(250);
  expect(buffer[2]).toBe(250);
  expect(a.v).toBe(1);
  const end=b.add(2);
  expect(end.i).toBe(3);
  expect(()=>end.v).toThrow(RangeError);
  expect(()=>{end.v=1;}).toThrow(RangeError);
  for(const n of [-1,0.25,3,Number.MAX_SAFE_INTEGER,Infinity,NaN])expect(()=>b.add(n)).toThrow(RangeError);
  for(const n of [-1,0.25,256,NaN,Infinity])expect(()=>{b.v=n;}).toThrow(RangeError);
  expect(c.v).toBe(250);
});

test("byte loops require proven allocation identity, mutability and scalar widths",()=>{
  const emit=(text:string)=>bytePointers(rustTokens(text,"docs"));
  expect(emit(transfer)).toContain("b.v = a.v;");
  for(const bad of [
    transfer.replace("mut b","b"),transfer.replace("b<stop","a<stop"),
    transfer.replace("*a;","n;"),transfer.replace("b.add(n)","b.add(-1)"),
    transfer.replace("*mut u8","*mut u16"),transfer.replace("b=b.add(1)","b=a"),
    transfer.replace("b=b.add(1)","b=b.add(1u8)"),transfer.replace("*b=*a","*b=256"),
    transfer.replace("let stop","let stop=b;let stop"),transfer.replace("transfer","Pmut"),
    transfer.replace("unsafe ",""),transfer.replace("transfer","transfer<T>"),
    transfer.replace("pub unsafe","#[other] pub unsafe"),
  ])expect(()=>emit(bad),bad).toThrow(SyntaxError);
});

test("with and without builtins the Rust loop and its aliases run under JIT and native AOT",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-byte-loop-"));
  try{
    const base=join(dir,"input"),file=join(base,"src/lib.rs");
    await Bun.write(join(base,"Cargo.toml"),'[package]\nname="buffers"\nedition="2021"\n');
    for(const arch of ["arm64","x64"])for(const name of ["no_builtins","with_builtins","transfer"]){
      const sibling=folder+"/"+name+".rs";
      const source=name==="transfer"?transfer:readFileSync(join(root,sibling),"utf8");
      const out=join(dir,arch,name);
      await Bun.write(file,source);
      const index=moduleIndex(base,out,hostCfg(arch,"linux")),target=index.target(file);
      const ts=translate(source,target,index.resolver(file,target,()=>undefined,true));
      if(name!=="transfer"){
        expect(fileSimilarity(sibling,source,ts).rawScore).toBeGreaterThanOrEqual(.6);
        expect(ts).toContain("while (s.i < end.i)");
        expect(ts).toContain("s.v = c;");
      }else expect(ts).toContain("一個位元組 🦀");
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const cfg=join(out,"tsconfig.json"),entry=join(out,"main.ts");
      await Bun.write(entry,`import {Pmut} from "@ptr";
import {${name==="transfer"?"transfer":"set_bytes"}} from "./src/lib";
const bytes=new Uint8Array([9,8,7,6,5,4,3,2]);
const p=new Pmut(bytes.subarray(1,7),1);
${name==="transfer"?"transfer(p,p.add(5),0);transfer(p,p.add(1),4);":"set_bytes(p.add(5),0,0);set_bytes(p.add(1),7,4);"}
console.log(p.i,p.v,bytes.join(","));`);
      const module=auditProbe(dir,target,cfg);
      expect(module.causes,module.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,entry,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("1 7 9,8,7,7,7,7,7,2\n");
      }
    }
  }finally{rmSync(dir,{force:true,recursive:true});}
},90000);

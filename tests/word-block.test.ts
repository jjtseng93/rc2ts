import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {Bytes} from "../src/host-byte-ptr";
import {u64} from "../src/host-words";
import {siphash_2_4_64_with_key} from "../output/rustc_middle/src/ptrauth/llvm_siphash/mod";
import {TEST_KEY,EXPECTED64} from "../output/rustc_middle/src/ptrauth/llvm_siphash/llvm_siphash_vectors";

const root=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_middle/src/ptrauth/llvm_siphash";
test("byte blocks and their tests retain source declarations, array sizes and borrowed calls",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-byte-block-"));
  try{
    const {targets}=sourceOptions(["--compiler-targets"]);
    const index=moduleIndex(root,dir,hostCfg(),new Map(),"../rust/library",[],undefined,undefined,undefined,targets);
    const generated=new Map<string,string>();
    const file=(name:string)=>join(root,rel,name+".rs");
    const run=(name:string,s:string)=>{
      const path=file(name),dest=index.target(path);
      return translate(s,dest,index.resolver(path,dest,dep=>generated.get(dep),true));
    };
    for(const name of ["mod","llvm_siphash_vectors","tests"]){
      const source=readFileSync(file(name),"utf8"),ts=run(name,source);
      generated.set(file(name),ts);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
      expect(readFileSync(join(out,rel,name+".ts"),"utf8")).toEndWith(ts);
    }
    const body=readFileSync(file("mod"),"utf8"),suite=readFileSync(file("tests"),"utf8");
    expect(run("mod",body.replaceAll("rotl","rotate_left"))).toContain("rotate_left(v1.v, 13n)");
    for(const [a,b] of [["bytes[6]","bytes[7]"],["[u8; 16]","[u8; 15]"],["&mut v1,","&mut v0,"],
      ["i += 8","i += 0"],["wrapping_add","saturating_add"],["0xFFFF","0"]]){
      expect(()=>run("mod",body.replace(a,b)),a).toThrow();
    }
    expect(()=>run("tests",suite.replace("[0u8; 64]","[0u8; 63]"))).toThrow();
    expect(()=>run("tests",suite.replace("super::*","crate::*"))).toThrow();
    generated.set(file("mod"),generated.get(file("mod"))!.replace("0xFFFFn","0xFFn"));
    expect(()=>run("tests",suite)).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("the actual input and fixed-key views are bounded, including nonzero offsets",()=>{
  const bytes=new Bytes(Uint8Array.from({length:67},(_,i)=>i)),key=Bytes.array([0,...TEST_KEY,0]).slice(1n,17n);
  for(let len=0;len<64;len++)
    expect(u64.to_le_bytes(siphash_2_4_64_with_key(bytes.slice(0n,BigInt(len)),key))).toEqual([...EXPECTED64[len]]);
  for(const n of [15n,17n])expect(()=>siphash_2_4_64_with_key(bytes,Bytes.zero(n))).toThrow();
  expect(()=>bytes.slice(2n,1n)).toThrow();
  expect(()=>bytes.slice(2n,68n)).toThrow();
  expect(()=>bytes.slice(2n,3n).byte(1)).toThrow();
});

test("JIT and Native run upstream reference vectors, discriminator and UTF-8 callers",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-byte-aot-"));
  try{
    for(const path of ["mod","tests","llvm_siphash_vectors"]){
      const audit=auditProbe(dir,join(out,rel,path+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"word-block-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString().trim().split("\n")).toEqual(["true true","f468"]);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

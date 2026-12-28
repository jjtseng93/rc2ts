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
import {assert_pair_eq} from "../src/host-unsigned";
import {Unhasher} from "../output/rustc_data_structures/src/unhash";
import {Fingerprint as F,impl} from "../output/rustc_data_structures/src/fingerprint";
import {Hash64} from "../output/rustc_hashes/src/lib";

const root=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const base="rustc_data_structures/src/",rel=base+"fingerprint";
test("pair methods, trait dictionaries and their permutation tests follow real providers",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-word-pair-"));
  try{
    const dep=join(dir,"rustc-stable-hash-0.1.2");
    await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="rustc-stable-hash"\nversion="0.1.2"\nedition="2021"\n');
    await Bun.write(join(dep,"src/lib.rs"),`mod sip128;mod stable_hasher;pub use sip128::SipHasher128Hash;
      pub use stable_hasher::FromStableHash;pub struct StableHasher<T>(T);
      mod hashers{pub struct SipHasher128;pub type StableSipHasher128=super::StableHasher<SipHasher128>;}
      pub use hashers::StableSipHasher128;`);
    await Bun.write(join(dep,"src/stable_hasher.rs"),"pub trait FromStableHash:Sized{type Hash;fn from(hash:Self::Hash)->Self;}");
    await Bun.write(join(dep,"src/sip128.rs"),"pub struct SipHasher128Hash(pub [u64;2]);");
    const {targets}=sourceOptions(["--compiler-targets"]);
    const index=moduleIndex(root,dir,hostCfg(),new Map(),"../rust/library",[dep],undefined,undefined,undefined,targets);
    const generated=new Map<string,string>();
    const file=(name:string)=>join(root,name+".rs");
    const run=(name:string,s:string)=>{
      const path=file(name),dest=index.target(path);
      return translate(s,dest,index.resolver(path,dest,dep=>generated.get(dep),true));
    };
    for(const name of ["rustc_hashes/src/lib",base+"unhash",rel,rel+"/tests"]){
      const source=readFileSync(file(name),"utf8"),ts=run(name,source);
      generated.set(file(name),ts);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      if(!name.startsWith(rel))continue;
      for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
      expect(readFileSync(join(out,name+".ts"),"utf8")).toEndWith(ts);
      expect(ts.endsWith("\n\n")).toBe(false);
    }
    const source=readFileSync(file(rel),"utf8"),suite=readFileSync(file(rel+"/tests"),"utf8");
    expect(run(rel,source.replaceAll("first_half","lo_bytes"))).toContain("lo_bytes.set(u64.to_le_bytes");
    expect(run(rel,source.replaceAll("wrapping_mul(3)","wrapping_mul(11)"))).toContain(".wrapping_mul(11n)");
    for(const [a,b] of [["repr(packed)","repr(transparent)"],["StableHashCtxt,","Other,"],
      ["self.0.wrapping_mul(3).wrapping_add(other.0)","self.0.wrapping_mul(3).wrapping_add(other.1)"],
      ["read_raw_bytes(16)","read_raw_bytes(8)"],["a.stable_hash","b.stable_hash"],
      ["crate::unhash::Unhasher","crate::hash::Unhasher"],["[8..16]","[7..16]"],["&Fingerprint(a, b)","&Fingerprint(a, a)"]])
      expect(()=>run(rel,source.replace(a,b)),a).toThrow();
    expect(()=>run(rel+"/tests",suite.replace("p.2","p.3"))).toThrow();
    expect(()=>run(rel+"/tests",suite.replace("p.0.combine_commutative","p.0.to_hex"))).toThrow();
    generated.delete(file(base+"unhash"));
    expect(()=>run(rel,source)).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
test("pair byte order, slice mutation, carries, packed copies and specialization",()=>{
  const max=(1n<<64n)-1n,x=F.new(Hash64.new(max),0n),y=F.new(1n,max);
  expect(F.combine_commutative(x,y)).toEqual(F.ZERO);
  expect(F.combine(x,y)).toEqual(F.new(max-1n,max));
  const bytes=Bytes.zero(18n);
  bytes.slice(1n,17n).try_into_mut().unwrap().set([1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16]);
  const pair=F.from_le_bytes(bytes.slice(1n,17n));
  expect(pair).toEqual(F.new(0x0807060504030201n,0x100f0e0d0c0b0a09n));
  expect(F.to_le_bytes(pair).data).toEqual(bytes.data.slice(1,17));
  expect(()=>F.from_le_bytes(bytes)).toThrow();
  expect(()=>F.from_le_bytes(bytes.slice(3n))).toThrow();
  expect(()=>bytes.slice(0n,2n).set([1])).toThrow();
  expect(()=>assert_pair_eq(x,y)).toThrow();
  const unhash=Unhasher.default();
  expect(()=>impl.generic(unhash)).toThrow();
  impl.Hash_forFingerprint(F.new(max,2n),impl.specialized(unhash));
  expect(unhash.finish()).toBe(1n);
  const writes:string[]=[],error=new Error("format");
  expect(impl.Display_forFingerprint(x,{write_str(s){writes.push(s);return {ok:false,error};}})).toEqual({ok:false,error});
  expect(writes).toEqual(["ffffffffffffffff"]);
});
test("mixed integer records and packed dictionary callers run in JIT and Native",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-word-pair-aot-"));
  try{
    for(const path of [rel,rel+".api",base+"stable_hash.int",base+"stable_hash.api"]){
      const audit=auditProbe(dir,join(out,path+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    for(const [entry,expected] of [
      [join(out,rel+"/tests.ts"),""],
      [join(import.meta.dir,"word-pair-aot.ts"),"34-44b-d 5,7,52,68 12n bd 224n 5n 1254378597012249509940n 0n"]]){
      const {probe,log,causes}=buildProbe(dir,entry);expect(causes,log).toBe(0);
      for(const command of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(command);expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString().trim()).toBe(expected);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

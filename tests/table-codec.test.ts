import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";
import {Config,type DefPathHashMap} from "../output/rustc_hir_id/src/def_path_hash_map";
import {Hash64,DefIndex,odht} from "../output/rustc_hir_id/src/def_path_hash_map.api";

const root=join(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
const id="rustc_hir_id/src/def_path_hash_map",file=join(compiler,id+".rs"),target=join(output,id+".ts");
const read=(f:string)=>readFileSync(f,"utf8"),source=read(file);
test("little endian table codecs preserve full u64 keys and DefIndex niches",()=>{
  const config=Config.default().clone(),key=Hash64.new(0x0807_0605_0403_0201n),index=DefIndex.from_u32(0x0403_0201);
  const k=config.encode_key(key),v=config.encode_value(index);
  expect([...k.bytes]).toEqual([1,2,3,4,5,6,7,8]);
  expect([...v.bytes]).toEqual([1,2,3,4]);
  expect(config.H.hash(k)).toBe(0x0807_0605);
  expect(config.decode_key(k)).toEqual(key);
  expect(config.decode_value(v)).toBe(index);
  for(const n of [0n,1n,2n**53n+1n,2n**64n-1n]){
    const hash=Hash64.new(n);
    expect(config.decode_key(config.encode_key(hash))).toEqual(hash);
  }
  for(const n of [-1n,2n**64n])expect(()=>config.encode_key(Hash64.new(n))).toThrow();
  const max=DefIndex.from_u32(0xffff_ff00);
  expect(config.decode_value(config.encode_value(max))).toBe(max);
  v.bytes.fill(255);
  expect(()=>config.decode_value(v)).toThrow();
  const map:DefPathHashMap=new odht.HashTableOwned(config);
  const next=Hash64.new(key.inner+1n);
  expect(map.insert(key,index)).toBeUndefined();
  expect(map.get(next)).toBeUndefined();
  expect(map.insert(next,max)).toBeUndefined();
  expect(map.insert(key,max)).toBe(index);
  key.inner=0n;
  expect(map.get(key)).toBeUndefined();
  expect(map.get(config.decode_key(k))).toBe(max);
  expect(map.get(next)).toBe(max);
  if(false){
    // @ts-expect-error encoded values are four bytes and cannot be used as keys
    config.decode_key(v);
    // @ts-expect-error raw numbers are not checked indices
    map.insert(key,42);
  }
});
test("the table client and the generated modules are native",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-odht-aot-"));
  try{
    for(const entry of [target,join(output,id+".api.ts")])expect(auditProbe(dir,entry).causes).toBe(0);
    const caller=join(import.meta.dir,"table-codec-aot.ts"),native=buildProbe(dir,caller);
    expect(native.causes,native.log).toBe(0);
    for(const command of [[process.execPath,caller],[native.probe]]){
      const p=Bun.spawnSync(command);
      expect(p.exitCode,p.stderr.toString()).toBe(0);
      expect(p.stdout.toString()).toBe("17 136 9833440827789222417n\n3\nundefined\nundefined undefined\n77 80 40\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);
test("source resolution checks the external configuration, key table and actual value declaration",async()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-odht-"));
  try{
    const dep=join(work,"odht-0.3.1");
    await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="odht"\nversion="0.3.1"\nedition="2021"\n[features]\nnightly=[]\n');
    await Bun.write(join(dep,"src/lib.rs"),`
      mod unhash;pub use unhash::UnHashFn;
      pub trait Config{
        type Key;type Value;type EncodedKey:ByteArray;type EncodedValue:ByteArray;type H:HashFn;
        fn encode_key(k:&Self::Key)->Self::EncodedKey;fn encode_value(v:&Self::Value)->Self::EncodedValue;
        fn decode_key(k:&Self::EncodedKey)->Self::Key;fn decode_value(v:&Self::EncodedValue)->Self::Value;
      }
      pub struct HashTableOwned<C:Config>{}
      impl<C:Config> HashTableOwned<C>{
        pub fn get(&self,key:&C::Key)->Option<C::Value>{}
        pub fn insert(&mut self,key:&C::Key,value:&C::Value)->Option<C::Value>{}
      }
    `);
    const hash=(n:number)=>Bun.write(join(dep,"src/unhash.rs"),`
      pub struct UnHashFn;
      impl HashFn for UnHashFn{#[inline] fn hash(bytes:&[u8])->u32{
        let len=bytes.len();u32::from_le_bytes(bytes[len-${n}..].try_into().unwrap())
      }}`);
    await hash(4);
    const word=join(compiler,"rustc_hashes/src/lib.rs"),generated=read(join(output,"rustc_hashes/src/lib.ts"));
    function renderer(arch:string,provider:string){
      const db=moduleIndex(compiler,work,hostCfg(arch),new Map(),undefined,[dep]),to=db.target(file);
      const r=db.resolver(file,to,f=>f===word?provider:undefined,true);
      return (s:string)=>translate(s,to,r);
    }
    for(const arch of ["arm64","x64"]){
      const render=renderer(arch,generated),ts=render(source);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(read(target)).toEndWith(ts);
      expect(render(source.replaceAll("DefPathHashMap","ByHash"))).toContain("type ByHash");
      if(arch==="x64")continue;
      for(const [a,b] of [["as_u64()","as_u32()"],["[u8; 8]","[u8; 4]"],["from_le_bytes","from_be_bytes"],
        ["UnHashFn","FxHashFn"],["as_u32()","index()"],["::DefIndex;","::DefId;"]]){
        expect(source.replace(a,b)).not.toBe(source);
        expect(()=>render(source.replace(a,b))).toThrow();
      }
    }
    expect(()=>renderer("arm64",generated.replace("inner: u64,","inner: u128,"))(source)).toThrow();
    await hash(3);
    expect(()=>renderer("arm64",generated)(source)).toThrow();
  }finally{rmSync(work,{recursive:true,force:true});}
},120_000);

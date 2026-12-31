import {test,expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";
import {collectionLibrary} from "./hash-package";

// Verify against both an isolated declaration surface and, optionally,
// the unmodified pinned package. Only the requested methods are admitted.
async function packageFixture(dir:string,registry?:string,changed=false){
  const pkg=join(registry??dir,"rustc-stable-hash-0.1.2");
  if(registry)return pkg;
  await Bun.write(join(pkg,"Cargo.toml"),'[package]\nname="rustc-stable-hash"\nversion="0.1.2"\nedition="2021"\n');
  await Bun.write(join(pkg,"src/lib.rs"),`mod stable_hasher;mod sip128;
pub mod hashers{pub type StableSipHasher128=super::StableHasher<SipHasher128>;}
pub use hashers::StableSipHasher128;`);
  await Bun.write(join(pkg,"src/stable_hasher.rs"),`
impl<H> StableHasher<H>{
   pub fn new()->Self {Default::default()}
   pub fn finish<W:FromStableHash<Hash=H::Hash>>(self)->W{W::from(self.state.finish())}
   fn default()->Self {StableHasher{state:Default::default(),}}
}
impl<H:ExtendedHasher> Hasher for StableHasher<H>{
   fn write(&mut self,bytes:&[u8]){self.state.write(bytes);}
   fn write_usize(&mut self,i:usize){self.state.short_write((i as u64).to_le_bytes());}
   fn write_i8(&mut self,i:i8){self.state.write_i8(i);}
   fn write_u8(&mut self,i:u8){self.state.write_u8(i);}
   fn write_i16(&mut self,i:i16){self.state.short_write((i as u16).to_le_bytes());}
   fn write_u16(&mut self,i:u16){self.state.short_write(i.${changed?"to_be_bytes":"to_le_bytes"}());}
   fn write_i32(&mut self,i:i32){self.state.short_write((i as u32).to_le_bytes());}
   fn write_u32(&mut self,i:u32){self.state.short_write(i.to_le_bytes());}
   fn write_i64(&mut self,i:i64){self.state.short_write((i as u64).to_le_bytes());}
   fn write_u64(&mut self,i:u64){self.state.short_write(i.to_le_bytes());}
   fn write_i128(&mut self,i:i128){self.state.write(&(i as u128).to_le_bytes());}
   fn write_u128(&mut self,i:u128){self.write_u64(i as u64);self.write_u64((i>>64) as u64);}
   fn write_isize(&mut self,i:isize){let value=i as u64;
     fn hash_value<H:ExtendedHasher>(state:&mut H,value:u64){state.write_u8(0xFF);state.short_write(value.to_le_bytes());}
     if value<0xFF{self.state.write_u8(value as u8);}else{hash_value(&mut self.state,value);}
   }
}`);
  await Bun.write(join(pkg,"src/sip128.rs"),`fn c_rounds(state:&mut State){compress!(state);}
fn d_rounds(state:&mut State){compress!(state);compress!(state);compress!(state);}`);
  return pkg;
}

const source=`use rustc_stable_hash::StableSipHasher128 as Sink;
use std::hash::Hasher as Write;
pub fn header(bytes:&[u8])->Sink{
    let mut state=Sink::new();
    state.write(bytes);
    state.write_u8(250);
    state.write_i8(-2);
    state.write_u16(514);
    state.write_i16(-3);
    state.write_u32(0x12345678);
    state.write_i32(-4);
    state
}
pub fn tail(state:&mut Sink,offset:isize,size:usize){
    state.write_u64(18446744073709551615);
    state.write_i64(-6);
    state.write_u128(18446744073709551616);
    state.write_i128(-7);
    state.write_isize(offset);
    state.write_usize(size);
}
pub fn empty()->Sink{Sink::default()}`;
const check=`import {header,tail,empty} from "./src/lib";
import {StableHasher} from "@rc2ts/hasher";
const digest={from(pair:[bigint,bigint]){return pair[0].toString(16)+" "+pair[1].toString(16);}};
const bytes=[240,159,166,128];
for(const offset of [-1,0,254,255,256,100003]){
  const h=header(bytes);
  tail(h,offset,3);
  const ref=StableHasher.new();
  const data=[...bytes,250,254,2,2,253,255,120,86,52,18,252,255,255,255];
  function le(v:bigint,count:number){for(let i=0;i<count;i++){data.push(Number(v&255n));v>>=8n;}}
  le(-1n,8);le(-6n,8);le(18446744073709551616n,16);le(-7n,16);
  if(offset>=0&&offset<255)data.push(offset);else {data.push(255);le(BigInt(offset),8);}
  le(3n,8);
  ref.write(new Uint8Array(data));
  if(h.finish(digest)!==ref.finish(digest))throw Error("incorrect byte order");
}
if(empty().finish(digest)!==StableHasher.new().finish(digest))throw Error("invalid default state");
console.log("ok");`;

test("the pinned stable sink receives the exact byte stream from renamed and borrowed writers",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-typed-hasher-"));
  try{
    const base=join(dir,"sample"),file=join(base,"src/lib.rs");
    await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n[dependencies]\nrustc-stable-hash="0.1.2"\n');
    const pkg=await packageFixture(dir,Bun.env.RC2TS_REGISTRY),lib=await collectionLibrary(dir,"pub use core::hash;");
    async function fixture(arch:string,rs:string,dep=pkg){
      await Bun.write(file,rs);
      const out=join(dir,arch),idx=moduleIndex(base,out,hostCfg(arch,"linux"),new Map(),lib,[dep]);
      const target=idx.target(file),r=idx.resolver(file,target,()=>undefined,true);
      const emit=()=>bodyModule(rustTokens(rs,true),r.recordIndex!(),r);
      return {emit,out,idx,target};
    }
    for(const arch of ["arm64","x64"]){
      const {emit,out,idx,target}=await fixture(arch,source);
      const ts=emit();
      expect(ts).toContain("StableHasher as Sink");
      expect(ts).toContain("type Hasher as Write");
      expect(ts).toContain("state.write_isize(offset)");
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[file,ts]]));
      const main=join(out,"main.ts"),cfg=join(out,"tsconfig.json");
      await Bun.write(main,check);
      expect(auditProbe(dir,target,cfg).causes).toBe(0);
      const {probe,causes,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const args of [[process.execPath,main],[probe]]){
        const r=Bun.spawnSync(args,{cwd:out});
        expect(r.exitCode,r.stderr.toString()).toBe(0);
        expect(r.stdout.toString()).toBe("ok\n");
      }
    }
    for(const bad of [
      source.replace("let mut state","let state"),
      source.replace("&mut Sink","&Sink"),
      source.replace("state.write_u8(250)","state.write_u8(-2i8)"),
      source.replace("use std::hash::Hasher as Write;",""),
      source.replace("state.write_i128(-7)","state.write_custom(-7)"),
      source.replace("state.write_u16(514)","state.write_u16(514,1)"),
      source.replace("state.write(bytes)","state.write_u64(bytes)"),
      source.replace("Sink::new()","Sink::<usize>::new()"),
    ])expect((await fixture("arm64",bad)).emit,bad).toThrow(SyntaxError);
    const wrong=await packageFixture(join(dir,"replaced"),undefined,true);
    expect((await fixture("arm64",source,wrong)).emit).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

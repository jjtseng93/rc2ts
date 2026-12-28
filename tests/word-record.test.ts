import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {flagIndex} from "./payload-flag-rules";
import {impl,Hash64,Hash128} from "../output/rustc_hashes/src/lib";
import type {unsigned_fmt} from "../src/host-unsigned";

const root=join(import.meta.dir,"../compiler"),out=join(import.meta.dir,"../output");
const rel="rustc_hashes/src/lib";
test("word records verify external tuple arity and share their actual type with ABI receivers",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-word-record-"));
  try{
    const file=join(root,rel+".rs"),source=readFileSync(file,"utf8");
    const dep=join(dir,"rustc-stable-hash-0.1.2");
    // Minimal external type declarations, with no copied implementation.
    await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="rustc-stable-hash"\nversion="0.1.2"\nedition="2021"\n');
    await Bun.write(join(dep,"src/lib.rs"),"mod sip128;mod stable_hasher;pub use sip128::SipHasher128Hash;pub use stable_hasher::FromStableHash;");
    await Bun.write(join(dep,"src/stable_hasher.rs"),"pub trait FromStableHash:Sized{type Hash;fn from(hash:Self::Hash)->Self;}");
    const tuple=(n:number)=>Bun.write(join(dep,"src/sip128.rs"),"pub struct SipHasher128Hash(pub [u64;"+n+"]);");
    await tuple(2);
    function build(){
      const index=moduleIndex(root,dir,hostCfg(),new Map(),"../rust/library",[dep]);
      const dest=index.target(file),r=index.resolver(file,dest,()=>undefined,true);
      return (source:string)=>translate(source,dest,r);
    }
    const run=build(),ts=run(source);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    for(const line of source.match(/\/\/[^\n]*/g)??[])expect(ts).toContain(line);
    expect(readFileSync(join(out,rel+".ts"),"utf8")).toEndWith(ts);
    expect(run(source.replaceAll("inner","bits"))).toContain("self.bits ^= rhs");
    for(const [a,b] of [["inner: u64","inner: i64"],["<< 64","<< 63"],["self.truncate()","self.other()"],["self.inner ^= rhs","self.inner |= rhs"]])
      expect(()=>run(source.replace(a,b)),a).toThrow();
    const client=join(root,"rustc_target/src/callconv/bpf.rs");
    function consumer(generated:string){
      const m=flagIndex(root,dir),dest=m.target(client);
      return translate(readFileSync(client,"utf8"),dest,m.resolver(client,dest,x=>x===file?generated:undefined,true));
    }
    expect(readFileSync(join(out,"rustc_target/src/callconv/bpf.ts"),"utf8")).toEndWith(consumer(ts));
    expect(()=>consumer(ts.replace("inner: u64,","inner: u128,"))).toThrow();
    await tuple(3);
    expect(()=>build()(source)).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
test("copy boundaries, two integer widths, sign-aware padding and formatter failures",()=>{
  const first=Hash64.ZERO;
  impl.BitXorAssign_forHash64.bitxor_assign(first,3n);
  expect(Hash64.as_u64(first)).toBe(3n);
  expect(Hash64.as_u64(Hash64.ZERO)).toBe(0n);
  expect(Hash64.as_u64(Hash64.wrapping_add(Hash64.new((1n<<64n)-1n),Hash64.new(1n)))).toBe(0n);
  const top=Hash128.new((1n<<128n)-1n);
  expect(Hash128.as_u128(Hash128.wrapping_add(top,Hash128.new(7n)))).toBe(6n);
  expect(Hash64.as_u64(Hash128.truncate(top))).toBe((1n<<64n)-1n);
  const writes:string[]=[];
  const f:unsigned_fmt.Formatter={options:{debug_hex:"upper",sign_plus:true,alternate:true,width:8,zero_pad:true},
    write_str(s){writes.push(s);return {ok:true,value:undefined};}};
  expect(impl.fmt.Debug_forHash64(Hash64.new(250n),f).ok).toBe(true);
  expect(writes.join("")).toBe("+0x000FA");
  const error=new Error("write");
  f.write_str=s=>{writes.push(s);return {ok:false,error};};
  expect(impl.fmt.LowerHex_forHash128(top,f)).toEqual({ok:false,error});
  expect(writes.join("")).toBe("+0x000FA+");
  expect(()=>new impl.FromStableHash_forHash128.Hash([1n,-1n])).toThrow();
});
test("mixed trait dictionaries, stable hash input and both widths run in JIT and Native",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-word-record-aot-"));
  try{
    for(const path of [rel,rel+".api"]){
      const audit=auditProbe(dir,join(out,path+".ts"));
      expect(audit.causes,audit.log).toBe(0);
    }
    const entry=join(import.meta.dir,"word-record-aot.ts"),{probe,log,causes}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(command);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      const pad="🌱".repeat(8),small="🌱".repeat(7);
      expect(result.stdout.toString().trim()).toBe("127n 922337203685477580917n 117n "+
        pad+"+40"+pad+"+922337203685477580840"+small+"+0x7f"+small+"+0x320000000000000075");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

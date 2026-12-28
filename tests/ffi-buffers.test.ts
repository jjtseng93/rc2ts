import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {translationIndex} from "../src/main";
import {ffiBuffers} from "../src/ffi-buffers";
import {configuredItems,hostCfg,rustTokens} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {LLVMRustStringWriteImpl as write,RustString} from "../output/rustc_llvm/src/lib";
import {Blame,build_string} from "../output/rustc_sanitizers/src/ignorelist/ffi";
import {exercise} from "./ffi-buffers-aot";
import {buildProbe} from "./native-audit";

const root=resolve(import.meta.dir,".."),compiler=join(root,"compiler");
const read=(file:string)=>readFileSync(file,"utf8");
const paths=["rustc_llvm/src/lib","rustc_sanitizers/src/ignorelist/ffi"];
async function options(tmp:string){
  const registry=join(tmp,"registry"),dep=join(registry,"libc-0.2.191"),lock=join(tmp,"Cargo.lock");
  await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="libc"\nversion="0.2.191"\nedition="2021"');
  await Bun.write(join(dep,"src/lib.rs"),"pub mod unix; pub use unix::*;");
  await Bun.write(join(dep,"src/unix.rs"),"pub type size_t=usize;");
  await Bun.write(lock,["rustc_llvm","rustc_sanitizers"].map(n=>'[[package]]\nname="'+n+'"\nversion="0.0.0"\ndependencies=["libc"]\n').join("")+
    '[[package]]\nname="libc"\nversion="0.2.191"\nsource="registry+https://example.invalid"');
  return ["--compiler-targets","--target-os=linux","--library="+resolve(root,"../rust/library"),"--registry="+registry,"--lockfile="+lock];
}

test("opaque buffers verify the complete conversion, destructor scope, ABI and macro expansion",async()=>{
  const tmp=mkdtempSync(join(tmpdir(),"opaque-"));
  try{
    const opts=await options(tmp);
    for(const arch of ["arm64","x64"]){
      const cfg=hostCfg(arch,"linux");
      const idx=translationIndex(compiler,join(tmp,arch),cfg,sourceOptions(opts));
      for(const path of paths){
        const file=join(compiler,path+".rs"),s=read(file),target=idx.target(file);
        const r=idx.resolver(file,target,()=>undefined,true);
        const ts=translate(s,target,r);
        expect(read(join(root,"output",path+".ts"))).toEndWith(ts);
        expect(similarity(s,ts)).toBeGreaterThanOrEqual(.6);
        const emit=(src:string)=>ffiBuffers(configuredItems(rustTokens(src,"docs"),r.cfg??cfg).tokens,r.recordIndex!,r.cfg??cfg);
        expect(emit(s.replaceAll("RustString","BufferRef"))).toContain("export type BufferRef");
        for(const [a,b] of [
          ["ptr::from_ref(self)","ptr::from_ref(other)"],["as *const RustString","as *mut RustString"],
          ["extern \"C\"","extern \"Rust\""],["closure(buf.as_opaque());",""],
          ["RefCell<Vec<u8>>","RefCell<Vec<u16>>"],["#[derive(Default)]",""],
          ["buf.into_inner()","buf.bytes"],["fn as_opaque(&self)","fn as_opaque(&mut self)"],
          ["unsafe(no_mangle)","inline"],["slice_ptr, slice_len","slice_ptr, other"],
          ["extend_from_slice","push"],["#[cfg(not($cfg))]","#[cfg($cfg)]"],
          ["$(fn $method();)*","$(fn $method() -> bool;)*"],["#[repr(C)]","#[repr(Rust)]"],
          ["self.line_no != 0","self.file_idx != 0"],["*mut Blame","*mut u64"],
          ["String::from_utf8(","String::from_utf8_lossy("],
        ]){
          if(!s.includes(a))continue;
          expect(emit(s.replace(a,b)),a).toBeUndefined();
        }
      }
    }
  }finally{rmSync(tmp,{recursive:true,force:true});}
},120000);

test("component selection is independent of host arch and invokes selected methods in order",async()=>{
  const tmp=mkdtempSync(join(tmpdir(),"llvm-components-"));
  try{
    const cfg=hostCfg("arm64","linux");
    const idx=translationIndex(compiler,tmp,cfg,sourceOptions([...await options(tmp),
      "--cfg=rustc_llvm:llvm_component=x86","--cfg=rustc_llvm:llvm_component=nvptx"]));
    const file=join(compiler,paths[0]+".rs"),s=read(file),target=idx.target(file);
    const ts=translate(s,target,idx.resolver(file,target,()=>undefined,true));
    expect(similarity(s,ts)).toBeGreaterThanOrEqual(.6);
    await Bun.write(target,ts);
    await idx.writePaths(new Map([[file,ts]]),true);
    const order=["X86TargetInfo","X86Target","X86TargetMC","X86AsmPrinter","X86AsmParser",
      "NVPTXTargetInfo","NVPTXTarget","NVPTXTargetMC","NVPTXAsmPrinter"];
    const method=(k:string)=>"LLVMInitialize"+k+"(){seen.push("+JSON.stringify(k)+");}";
    const probe=join(tmp,"check.ts");
    await Bun.write(probe,'import {initialize_available_targets} from "./'+paths[0]+'";\n'+
      'const seen:string[]=[];\ninitialize_available_targets({'+[...order,"ARMTargetInfo"].map(method).join(",")+
      '});\nconsole.log(seen.join(","));');
    const build=buildProbe(tmp,probe,join(tmp,"tsconfig.json"));
    expect(build.causes,build.log).toBe(0);
    for(const cmd of [[process.execPath,probe],[build.probe]]){
      const r=Bun.spawnSync(cmd,{cwd:tmp});
      expect(r.exitCode,r.stderr.toString()).toBe(0);
      expect(r.stdout.toString().trim()).toBe(order.join(","));
    }
  }finally{rmSync(tmp,{recursive:true,force:true});}
},120000);

test("split UTF-8, BOM, non-text bytes, copy semantics and invalid pointer lifetimes",()=>{
  expect(exercise()).toBe("0,13,255,7|\uFEFF中文🦀\0|240,159");
  expect(build_string(()=>{}).expect("valid empty string")).toBe("");
  const text="🦀中文🌈".repeat(64);
  const data=new TextEncoder().encode(text);
  expect(build_string(b=>{
    for(let i=0;i<data.length;i+=3){
      const part=data.subarray(i,i+3);
      write(b,part,part.length);
    }
  }).expect("Unicode stream")).toBe(text);
  const invalid=build_string(b=>write(b,Uint8Array.of(0xc0,0x80),2));
  expect(invalid.ok).toBe(false);
  if(!invalid.ok)expect([...invalid.error.into_bytes()]).toEqual([0xc0,0x80]);
  let escaped!:RustString;
  for(const bad of [-1,1.25,NaN,Infinity,2]){
    expect(()=>RustString.build_byte_buffer(b=>{escaped=b;write(b,new Uint8Array(1),bad);})).toThrow(RangeError);
    expect(()=>write(escaped,data,0)).toThrow(ReferenceError);
  }
  const r=RustString.build_byte_buffer(b=>{escaped=b;write(b,data,2);});
  expect([...r]).toEqual([...data.subarray(0,2)]);
  expect(()=>write(escaped,data,1)).toThrow(ReferenceError);
  expect(Blame.is_none({file_idx:2,line_no:0})).toBe(true);
  expect(Blame.is_some({file_idx:0,line_no:1})).toBe(true);
});

test("a single stream writer handles valid and incomplete input in JIT and native AOT",()=>{
  const tmp=mkdtempSync(join(tmpdir(),"ffi-jit-"));
  try{
    const entry="tests/ffi-buffers-aot.ts",build=buildProbe(tmp,entry);
    expect(build.causes,build.log).toBe(0);
    for(const cmd of [[process.execPath,entry],[build.probe]]){
      const r=Bun.spawnSync(cmd,{cwd:root});
      expect(r.exitCode,r.stderr.toString()).toBe(0);
      expect(r.stdout.toString()).toBe(exercise()+"\n");
    }
  }finally{rmSync(tmp,{force:true,recursive:true});}
},120000);

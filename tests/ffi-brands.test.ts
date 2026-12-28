import {expect,test} from "bun:test";
import {existsSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {translationIndex} from "../src/main";
import {sourceOptions} from "../src/source-options";
import {hostCfg,configuredItems,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {opaqueBrands} from "../src/ffi-brands";
import {ffiDisplay} from "../src/ffi-format";
import {Debug} from "../output/rustc_codegen_llvm/src/value";
import {FunctionSignature,Type,Value} from "../output/rustc_codegen_llvm/src/llvm/ffi/branded";
import {TypeKind} from "../output/rustc_codegen_llvm/src/llvm/ffi.TypeKind.raw";
import {PhantomData} from "../output/rustc_codegen_llvm/src/llvm/ffi/branded.imports";
import {buildProbe} from "./native-audit";
import {verify,Descriptor,Operand,Out} from "./ffi-brands-aot";

const root=resolve(import.meta.dir,".."),compiler=join(root,"compiler"),out=join(root,"output");
const read=(path:string)=>readFileSync(path,"utf8");
const prefix="rustc_codegen_llvm/src/";
const lib="rustc_llvm/src/lib.rs";
const parts=["llvm/ffi/branded","value"];

test("lifetime brands and writer projections require the actual unsafe wrappers and dependencies",()=>{
  for(const arch of ["arm64","x64"]){
    const cfg=hostCfg(arch,"linux"),idx=translationIndex(compiler,out,cfg,
      sourceOptions(["--compiler-targets","--library="+resolve(root,"../rust/library")]));
    for(const unit of parts){
      const file=join(compiler,prefix+unit+".rs"),s=read(file),target=idx.target(file);
      const provider=(dep:string)=>existsSync(idx.target(dep))?read(idx.target(dep)):undefined;
      const resolve=idx.resolver(file,target,provider,true);
      const result=translate(s,target,resolve);
      expect(read(target)).toEndWith(result);
      expect(similarity(s,result)).toBeGreaterThanOrEqual(.6);
      const emit=(src:string)=>{
        const tokens=configuredItems(rustTokens(src,"docs"),resolve.cfg??cfg).tokens;
        return (unit==="value"?ffiDisplay:opaqueBrands)(tokens,resolve.recordIndex!);
      };
      if(unit==="value"){
        expect(emit(s.replaceAll("non-UTF8 value","資料🦀"))).toContain("資料🦀");
      }else{
        expect(emit(s.replaceAll("wrap_llcx","wrap_any_context"))).toContain("wrap_any_context");
        expect(emit(s.replace("::Function {","::Vector {"))).toContain("TypeKind.Vector");
      }
      for(const [before,after] of [
        ["fn(&'a ()) -> &'a ()","fn(&'a ()) -> ()"],["#[repr(transparent)]","#[repr(C)]"],
        ["ptr::NonNull<ModuleRaw>","ptr::NonNull<ContextRaw>"],["self.llmod_raw","self.llcx_raw"],
        ['extern "C"','extern "Rust"'],["unsafe fn wrap","fn wrap"],["Context { llcx_raw,","Context { other,"],
        ["super::TypeKind::Function","super::TypeKind::Missing"],[".to_rust()",".convert()"],
        ["Some(Self(ty))","None"],["&self.0","&self.1"],["fmt::Debug for","fmt::Display for"],
        ["LLVMRustWriteValueToString","LLVMRustWriteTypeToString"],["*self, s","*other, s"],
        ["f.write_str(","f.write_char("],[".expect(",".unwrap_or("],["llvm::build_string","llvm::build_byte_buffer"],
      ]){
        if(s.includes(before))expect(emit(s.replace(before,after)),before).toBeUndefined();
      }
      for(const block of [lib,...unit==="value"?[prefix+parts[0]+".rs"]:[]]){
        const missing=idx.resolver(file,target,p=>p===join(compiler,block)?undefined:provider(p),true);
        expect(()=>translate(s,target,missing)).toThrow();
      }
    }
  }
},120000);

test("enum and generic specializations include their imports in the source score",()=>{
  const input=(file:string)=>read(join(compiler,prefix+file+".rs"));
  const code=(file:string)=>read(join(out,prefix+file+".ts"));
  const ffi=input("llvm/ffi"),ty=input("type_"),mod=input("llvm/mod"),buffer=read(join(compiler,lib));
  const raw=ffi.slice(ffi.indexOf("pub(crate) struct RawEnum"),ffi.indexOf("pub(crate) enum LLVMRustResult"));
  const kind=ffi.slice(ffi.indexOf("pub(crate) enum TypeKind"),ffi.indexOf("/// LLVMAtomicRmwBinOp"));
  expect(similarity(raw+kind,code("llvm/ffi.TypeKind.raw"))).toBeGreaterThanOrEqual(.6);
  const debug=ty.slice(ty.indexOf("impl<'ll> fmt::Debug"),ty.indexOf("impl<'ll> CodegenCx"));
  expect(similarity(debug,code("type_.Debug"))).toBeGreaterThanOrEqual(.6);
  const generic=buffer.slice(buffer.indexOf("impl RustString {"),buffer.indexOf("/// Underlying implementation"));
  const functions=mod.slice(mod.indexOf("pub(crate) fn build_string("),mod.indexOf("\n}",mod.indexOf("pub(crate) fn build_byte_buffer("))+2);
  const uses=mod.split("\n").filter(line=>line==="use std::string::FromUtf8Error;"||line==="use rustc_llvm::RustString;").join("\n");
  for(const key of ["Type","Value"]){
    const body=code("llvm/mod.build_string."+key);
    expect(similarity(uses+generic+functions,body)).toBeGreaterThanOrEqual(.6);
  }
});

test("checked C enum holes, lifetimes, borrowed identity and errors from both formatters",()=>{
  expect(verify()).toBe("i8 (ptr)@中文🦀");
  const d=new Descriptor(0),ty:Type<1>={llty_raw:d,_invariant_ll:PhantomData};
  for(let k=0;k<20;k++){
    d.code=k;
    if(k===15)expect(()=>FunctionSignature.from_type(ty)).toThrow("enum value returned by LLVM should be known");
    else expect(FunctionSignature.from_type(ty)).toEqual(k===TypeKind.Function?[ty]:null);
  }
  for(const k of [NaN,1.2,-1,20,0xffffffff]){
    d.code=k;
    expect(()=>FunctionSignature.from_type(ty)).toThrow();
  }
  d.code=TypeKind.Function;
  const sig=FunctionSignature.from_type(ty)!;
  expect(FunctionSignature.fmt(sig,new Out(true)).ok).toBe(false);
  const val:Value<1>={llval_raw:new Operand(true),_invariant_ll:PhantomData};
  const log=new Out();
  expect(()=>Debug.fmt(val,log)).toThrow("non-UTF8 value description from LLVM");
  expect(log.text).toBe("");
});

test("type and value formatters run together with distinct FnOnce specializations",()=>{
  const tmp=mkdtempSync(join(tmpdir(),"ffi-brands-"));
  try{
    const entry="tests/ffi-brands-aot.ts",build=buildProbe(tmp,entry);
    expect(build.causes,build.log).toBe(0);
    for(const cmd of [[process.execPath,entry],[build.probe]]){
      const r=Bun.spawnSync(cmd,{cwd:root});
      expect(r.exitCode,r.stderr.toString()).toBe(0);
      expect(r.stdout.toString()).toBe("i8 (ptr)@中文🦀\n");
    }
  }finally{rmSync(tmp,{recursive:true,force:true});}
},120000);

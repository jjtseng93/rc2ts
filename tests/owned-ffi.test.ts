import {expect,test} from "bun:test";
import {existsSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {translationIndex} from "../src/main";
import {ownedForeign} from "../src/owned-foreign";
import {hostCfg,rustTokens} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {Pointer} from "../src/c-owners";
import {buildProbe} from "./native-audit";
import {exercise} from "./owned-ffi-aot";

const root=resolve(import.meta.dir,".."),compiler=join(root,"compiler"),out=join(root,"output");
const read=(file:string)=>readFileSync(file,"utf8");
const prefix="rustc_codegen_llvm/src/back/";
const options=sourceOptions(["--compiler-targets","--library="+resolve(root,"../rust/library")]);

test("owned foreign handles follow the actual C signatures on both targets",()=>{
  for(const arch of ["arm64","x64"]){
    const index=translationIndex(compiler,out,hostCfg(arch,"linux"),options);
    for(const unit of ["owned_mc_subtarget_info","owned_target_machine"]){
      const file=join(compiler,prefix+unit+".rs"),source=read(file),target=index.target(file);
      const resolver=index.resolver(file,target,dep=>{
        const path=index.target(dep);
        if(existsSync(path))return read(path);
      },true);
      const ts=translate(source,target,resolver);
      expect(read(target)).toEndWith(ts);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("NonNull.new(");
      expect(ts).toContain("[Symbol.dispose]()");
      const emit=(s:string)=>ownedForeign(rustTokens(s,true),resolver.recordIndex!);
      const moved=emit(source.replaceAll("Owned","Resource").replaceAll("_unique","_owner"));
      expect(moved).toContain("export class Resource");
      expect(moved).toContain("_owner.take()");
      for(const [before,after] of [
        ["std::ptr::NonNull","std::ptr::Other"],["SmallCStr::from(triple)","SmallCStr::from(other)"],
        ["cpu.as_ptr()","cpu"],["features.as_ptr()","features.as_mut_ptr()"],
        ["impl Drop","impl Clone"],["&mut self","&self"],
        ["LLVMRustCreate","WrongCreate"],["Dispose","Release"],
        ["triple: SmallCStr","cpu: SmallCStr"],["&CStr","&str"],
        ["Result<Self","Option<Self"],["NonNull::new","NonNull::new_unchecked"],
      ]){
        const changed=source.replaceAll(before,after);
        expect(changed).not.toBe(source);
        expect(emit(changed),before).toBeUndefined();
      }
      if(unit==="owned_target_machine"){
        expect(emit(source.replace("large_data_threshold: u64","large_data_threshold: bool"))).toBeUndefined();
        expect(emit(source.replace("llvm::CodeModel","llvm::RelocModel"))).toBeUndefined();
        expect(emit(source.replace("level: llvm::CodeGenOptLevel","level: llvm::FloatAbi"))).toBeUndefined();
      }else{
        expect(emit(source.replace('["+", feat, ","]','["-", feat, ";"]'))).toContain('["-", feat, ";"]');
        expect(emit(source.replace("features.len()","features.capacity()"))).toBeUndefined();
      }
    }
  }
},120000);

test("the owner invalidates before release, including when the external callback throws",()=>{
  const handle={},ptr=new Pointer(handle);
  expect(ptr.as_ref()).toBe(handle);
  const drop=(value:object)=>{
    expect(value).toBe(handle);
    expect(()=>ptr.take()).toThrow("already released");
    throw Error("dispose failed");
  };
  expect(()=>drop(ptr.take())).toThrow("dispose failed");
  expect(()=>ptr.as_ref()).toThrow("already released");
  const created=exercise(false),failed=exercise(true);
  expect(created.slice(-4)).toEqual(["+neon,+函式🦀,","+neon,","dispose subtarget","dispose machine"]);
  expect(created.slice(4,6)).toEqual(["測試🦀.dwo","程式.o"]);
  expect(failed.slice(-2)).toEqual(["error 1","error 2"]);
  expect(failed.some(v=>v.startsWith("dispose"))).toBe(false);
});

test("both handles use the same argument bytes and disposal order in JIT and Native AOT",()=>{
  const tmp=mkdtempSync(join(tmpdir(),"rc2ts-owned-"));
  try{
    const entry="tests/owned-ffi-aot.ts",build=buildProbe(tmp,entry);
    expect(build.causes,build.log).toBe(0);
    const jit=Bun.spawnSync([process.execPath,entry],{cwd:root});
    const native=Bun.spawnSync([build.probe],{cwd:tmp});
    expect(jit.exitCode).toBe(0);
    expect(native.exitCode,native.stderr.toString()).toBe(0);
    expect(native.stdout.toString()).toBe(jit.stdout.toString());
    expect(native.stdout.toString()).toContain("+neon,+函式🦀,|+neon,|dispose subtarget|dispose machine");
  }finally{rmSync(tmp,{force:true,recursive:true});}
},120000);

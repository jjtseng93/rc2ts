import {expect,test} from "bun:test";
import {existsSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {translationIndex} from "../src/main";
import {foreignBuilder} from "../src/foreign-builder";
import {hostCfg,rustTokens} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";
import {Calls,moduleHandle} from "./foreign-builder-aot";
import {DIBuilderBox} from "../output/rustc_codegen_llvm/src/debuginfo/di_builder";
import {Slice} from "../output/rustc_codegen_llvm/src/debuginfo/di_builder.ffi";

const root=resolve(import.meta.dir,".."),compiler=join(root,"compiler"),out=join(root,"output");

const read=(file:string)=>readFileSync(file,"utf8");

test("borrowed foreign extension traits resolve signatures, lifetimes, tags and operand order",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-c-types-"));
  try{
    const dep=join(dir,"registry/libc-0.2.191"),lock=join(dir,"Cargo.lock");
    await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="libc"\nversion="0.2.191"\nedition="2021"\n');
    await Bun.write(join(dep,"src/lib.rs"),"pub use core::ffi::c_uint;");
    await Bun.write(lock,'[[package]]\nname="rustc_codegen_llvm"\nversion="0.0.0"\ndependencies=["libc"]\n'+
      '[[package]]\nname="libc"\nversion="0.2.191"\nsource="registry+https://example.invalid"\n');
    const options=sourceOptions(["--compiler-targets","--library="+resolve(root,"../rust/library"),"--registry="+join(dir,"registry"),"--lockfile="+lock]);
    for(const arch of ["arm64","x64"]){
      const index=translationIndex(compiler,out,hostCfg(arch,"linux"),options);
      const file=join(compiler,"rustc_codegen_llvm/src/debuginfo/di_builder.rs"),source=read(file),target=index.target(file);
      const resolver=index.resolver(file,target,dep=>{
        const path=index.target(dep);
        if(existsSync(path))return read(path);
      },true);
      const emit=(s:string)=>foreignBuilder(rustTokens(s,true),resolver.recordIndex!);
      const ts=translate(source,target,resolver);
      expect(read(target)).toEndWith(ts);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("ptr.take(this.raw)");
      expect(ts).toContain("SAFETY:");
      expect(ts).toContain("All other methods have default bodies");
      const renamed=emit(source.replaceAll("DIBuilderBox","管理員").replaceAll("create_static_variable","variable")
        .replaceAll("addr_ops","指令").replaceAll("align_in_bits","位元").replaceAll("'ll","'arena"));
      expect(renamed).toContain("class 管理員<$arena>");
      expect(renamed).toContain("variable(");
      expect(renamed).toContain("指令.as_ptr(), 指令.len()");
      expect(renamed).toContain("let 位元");
      for(const [from,to] of [
        ["raw: ptr::NonNull","raw: ptr::Optional"],["llvm::LLVMCreateDIBuilder","llvm::LLVMDisposeDIBuilder"],
        ["llvm::MD_dbg","llvm::MD_unknown"],["llvm::LLVMGlobalSetMetadata","llvm::LLVMGlobalAddMetadataX"],
        ["name.len(),","linkage_name.len(),"],[".bits() as u32",".bytes() as u32"],
        ["addr_ops.len()","addr_ops.capacity()"],["as_ref() }","as_mut() }"],[".unwrap()",".unwrap_or_default()"],
        ["llvm::Metadata,","llvm::Value<'ll>,"],["let expr = self.create_expression(&[]);","let expr = file;"],
        ["self.raw) };","other.raw) };"],["addr_ops: &[u64]","addr_ops: &[u32]"],
      ]){
        expect(source).toContain(from);
        expect(emit(source.replace(from,to)),from).toBeUndefined();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("borrowed builders cannot outlive the native owner, even if the destructor fails",()=>{
  const api=new Calls();
  api.fail=true;
  expect(()=>DIBuilderBox.new(moduleHandle,api)).toThrow("null foreign handle");
  expect(api.trace).toBe("C");
  api.fail=false;
  const owner=DIBuilderBox.new(moduleHandle,api),borrow=owner.as_ref();
  api.disposeFailure=true;
  expect(()=>owner[Symbol.dispose]()).toThrow("release failed");
  expect(()=>owner.as_ref()).toThrow("already released");
  expect(()=>owner[Symbol.dispose]()).toThrow("already released");
  expect(()=>borrow.create_expression(Slice.empty())).toThrow("already released");
  expect(api.trace).toBe("CCD");
});

test("UTF-8 byte lengths, non-null empty expressions and alignment are preserved in JIT and native AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-builder-"));
  try{
    const entry=join(import.meta.dir,"foreign-builder-aot.ts"),{probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,"--tsconfig-override=output/tsconfig.json",entry],[probe]]){
      const run=Bun.spawnSync(command,{cwd:root});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

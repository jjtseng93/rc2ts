import {test,expect} from "bun:test";
import {mkdtempSync,rmSync,readFileSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {Calls,run} from "./coverage-ffi-aot";
import * as cov from "../output/rustc_codegen_llvm/src/coverageinfo/llvm_cov";
import {CString} from "../src/std-ffi";
import {RustString,LLVMRustStringWriteImpl as write} from "../output/rustc_llvm/src/lib";

const root=resolve(import.meta.dir,".."),prefix="rustc_codegen_llvm/src/",id=prefix+"coverageinfo/llvm_cov";
const compiler=join(root,"compiler"),output=join(root,"output");
const read=(file:string)=>readFileSync(file,"utf8");
const callbacks=["covmap_var_name","covmap_section_name","covfun_section_name","write_filenames_to_buffer","write_function_mappings_to_buffer"];

test("borrowed repr(C) tables, streams, lifetime brands and safety on both targets",async()=>{
    await verifyPass({file:id+".rs"},(src,gen)=>{
        const code=gen(src.replaceAll("mapping_version","版本").replaceAll("code_regions","代碼").replaceAll("covmap variable","🦀"));
        expect(code).toContain("export function 版本");
        expect(code).toContain("代碼.length");
        expect(code).toContain("🦀");
        for(const [from,to] of [
            ["FilenamesToBuffer","FunctionMappingsToBuffer"],["code_regions.len()","branch_regions.len()"],
            ["pointers.len()","lengths.len()"],["LLVMRustCoverageWriteCovmapVarNameToString","LLVMRustCoverageMappingVersion"],
            ["Module<'ll>","Value<'ll>"],[".unzip",".collect"],["LLVMRustCoverageHashBytes","LLVMRustCoverageCreatePGOFuncNameVar"],
            ["#[derive(Debug, Default)]","#[derive(Debug)]"],[".is_empty()",".is_some()"],["&[u32]","&[u64]"],
        ])expect(()=>gen(src.replace(from,to)),from).toThrow();
    },resolve(root,"../rust/library"));
},240_000);

test("every closure specialization counts its imports and both generic bodies",()=>{
    const base=read(join(compiler,prefix+"llvm/mod.rs")),lib=read(join(compiler,"rustc_llvm/src/lib.rs"));
    const impl=lib.slice(lib.indexOf("impl RustString {"),lib.indexOf("/// Underlying implementation"));
    const start=base.indexOf("pub(crate) fn build_byte_buffer(");
    const src=base.split("\n").find(x=>x==="use rustc_llvm::RustString;")+"\n"+impl+base.slice(start,base.indexOf("\n}",start)+2);
    for(const name of callbacks){
        const file=join(output,prefix+"llvm/mod.build_byte_buffer."+name+".ts");
        expect(similarity(src,read(file)),name).toBeGreaterThanOrEqual(.60);
    }
});

test("fallible strings preserve arbitrary bytes, reject interior NUL and release on unwind",()=>{
    const calls=new Calls(),input=Uint8Array.of(255,254),c=CString.new(input).expect("name");
    input[0]=0;
    expect(Array.from(c.as_bytes())).toEqual([255,254]);
    expect(Array.from(c.as_ptr())).toEqual([255,254,0]);
    calls.variable="🦀\0";
    expect(()=>cov.covmap_var_name(calls)).toThrow("covmap variable name should not contain NUL");
    let received:RustString|undefined;
    calls.LLVMRustCoverageWriteCovmapVarNameToString=s=>{received=s;throw Error("foreign failure");};
    expect(()=>cov.covmap_var_name(calls)).toThrow("foreign failure");
    expect(received).toBeDefined();
    expect(()=>write(received!,input,1)).toThrow("expired byte buffer");
    let order="";
    expect(()=>cov.write_filenames_to_buffer(calls,[{as_ref(){order+="a";return "";}},{as_ref(){order+="b";throw Error("borrow");}},{as_ref(){order+="c";return "";}}])).toThrow("borrow");
    expect(order).toBe("ab");
});

test("all five writer closures, formatted handles and UTF-8 agree in JIT and Native",()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-coverage-native-"));
    try{
        for(const name of [id+".ts",id+".llvm.ts"]){
            const {causes,log}=auditProbe(dir,join(output,name));expect(causes,log).toBe(0);
        }
        const entry=join(import.meta.dir,"coverage-ffi-aot.ts"),expected=run();
        expect(expected).toBe("__llvm_coverage_mapping\0,__llvm_covmap\0,__llvm_covfun\0/名\0🦀.rs/2,1,1,1,1,255/fedcba9876543210/6/i8 (ptr)@中文🦀");
        const {probe,causes,log}=buildProbe(dir,entry);expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,entry],[probe]]){
            const result=Bun.spawnSync(cmd,{cwd:dir});
            expect(result.exitCode,result.stderr.toString()).toBe(0);
            expect(result.stdout.toString().trim()).toBe(expected);
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},180_000);

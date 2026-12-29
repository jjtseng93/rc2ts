import {expect,test} from "bun:test";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {mkdtempSync,rmSync} from "node:fs";
import {verifyPass} from "./patch-pass-fixture";
import {auditProbe,buildProbe} from "./native-audit";
import {ByteSlice,CStr,Ok} from "../src/std-ffi";
import {link} from "../output/rustc_codegen_llvm/src/back/archive";
import type {ObjectReader} from "../output/rustc_codegen_llvm/src/back/archive.api";
import {Calls} from "./foreign-reader-aot";

const root=resolve(import.meta.dir,".."),file="rustc_codegen_llvm/src/back/archive";

test("reader callback types and byte prefixes follow the selected source",async()=>{
    const tmp=mkdtempSync(join(tmpdir(),"reader-registry-"));
    try{
        const dep=join(tmp,"ar_archive_writer-0.5.5");
        await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="ar_archive_writer"\nversion="0.5.5"\nedition="2024"');
        // The declaration fixture is only parsed by the resolver.
        await Bun.write(join(dep,"src/lib.rs"),`
            pub type GetSymbolsFn=fn(buf:&[u8],f:&mut dyn FnMut(&[u8])->std::io::Result<()>)->std::io::Result<bool>;
            pub type Is64BitObjectFileFn=fn(buf:&[u8])->bool;
            pub type IsECObjectFileFn=fn(buf:&[u8])->bool;
            pub type IsAnyArm64CoffFn=fn(buf:&[u8])->bool;
            pub type GetXCoffMemberAlignmentFn=fn(buf:&[u8])->u32;
            pub struct ObjectReader{
                pub get_symbols:GetSymbolsFn,
                pub is_64_bit_object_file:Is64BitObjectFileFn,
                pub is_ec_object_file:IsECObjectFileFn,
                pub is_any_arm64_coff:IsAnyArm64CoffFn,
                pub get_xcoff_member_alignment:GetXCoffMemberAlignmentFn,
            }
            pub const DEFAULT_OBJECT_READER:ObjectReader=ObjectReader{
                get_symbols:object_reader::get_native_object_symbols,
                is_64_bit_object_file:object_reader::is_64_bit_symbolic_file,
                is_ec_object_file:object_reader::is_ec_object,
                is_any_arm64_coff:object_reader::is_any_arm64_coff,
                get_xcoff_member_alignment:object_reader::get_member_alignment,
            };
        `);
        await verifyPass({file:file+".rs"},(source,gen)=>{
            const code=gen(source.replaceAll("LlvmArchiveBuilderBuilder","建構器").replaceAll("error_callback","失敗")
                .replace("LLVM error: {}","失敗🦀 {}").replace("b'B'","b'Z'"));
            expect(code).toContain("class 建構器");
            expect(code).toContain("function 失敗(");
            expect(code).toContain("失敗🦀 ");
            expect(code).toContain("[90, 67,");
            for(const [a,b] of [
                ["LLVMRustGetSymbols","LLVMRustIsECObject"],["LLVMRustIsECObject","LLVMRustGetSymbols"],
                ["starts_with","ends_with"],["b'B'","300"],[".to_bytes()",".to_str()"],
                ["*const c_char","*mut c_char"],["io::Result<bool>","io::Result<()>"],
                ["&raw mut *state","&raw const *state"],["&LLVM_OBJECT_READER","&DEFAULT_OBJECT_READER"],
                ["return Err(error)","return Ok(false)"],["err.is_null()","!err.is_null()"],
            ])expect(()=>gen(source.replace(a,b)),a).toThrow();
        },resolve(root,"../rust/library"),[dep]);
    }finally{rmSync(tmp,{recursive:true,force:true});}
},210_000);

test("borrowed symbol and error views retain offsets, no copy and lossy UTF-8",()=>{
    const data=Uint8Array.of(0,97,255,0,33);
    const name=CStr.from_ptr(data.subarray(1)),slice=name.to_bytes();
    expect(name.to_string_lossy()).toBe("a�");
    data[1]=98;
    expect(slice.len()).toBe(2);
    expect(slice.as_ptr()[0]).toBe(98);
    expect(slice.as_ptr().buffer).toBe(data.buffer);
    expect(slice.starts_with([98,255])).toBeTrue();
    expect(slice.starts_with([98,255,0])).toBeFalse();
    const calls=new Calls(),ar={new(sess:string,reader:ObjectReader){return {sess,reader};}};
    const {reader}=link(calls,ar,{get_xcoff_member_alignment(b){return b.len();}}).new_archive_builder("symbols");
    calls.mode=1;
    for(const bytes of [[],[66],[66,67,192],[66,67,192,221],[222,206,23,10]]){
        expect(reader.get_symbols(new ByteSlice(new Uint8Array(bytes)),()=>Ok(undefined)).error.message).toBe("LLVM error: A�");
    }
});

test("JIT and Native run symbols, all object queries, warnings and boxed errors",()=>{
    const dir=mkdtempSync(join(tmpdir(),"reader-native-"));
    try{
        for(const path of [file+".ts",file+".api.ts"]){
            const {causes,log}=auditProbe(dir,join(root,"output",path));expect(causes,log).toBe(0);
        }
        const entry=join(import.meta.dir,"foreign-reader-aot.ts");
        const {probe,causes,log}=buildProbe(dir,entry);expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,entry],[probe]]){
            const result=Bun.spawnSync(cmd,{cwd:dir});
            expect(result.exitCode,result.stderr.toString()).toBe(0);
            expect(result.stdout.toString().trim()).toBe("w3,e3,a3,s3,s3,s3,s4,s5/255,240.159.166.128,255/LLVM error: A�");
            expect(result.stderr.toString()).toBe("warning: Failed to read symbol table from LLVM bitcode: LLVM error: A�\n".repeat(2));
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},240_000);

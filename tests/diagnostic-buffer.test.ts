import {test,expect} from "bun:test";
import {mkdtempSync,rmSync,readFileSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {verifyPass} from "./patch-pass-fixture";
import {Calls,run} from "./diagnostic-buffer-aot";
import {DiagnosticKind as Dk} from "../output/rustc_codegen_llvm/src/llvm/diagnostic.api";
import {LLVMRustStringWriteImpl as write} from "../output/rustc_llvm/src/lib";

const root=resolve(import.meta.dir,".."),prefix="rustc_codegen_llvm/src/llvm/",id=prefix+"diagnostic";
const compiler=join(root,"compiler"),output=join(root,"output");
const read=(file:string)=>readFileSync(file,"utf8");

test("diagnostic kind dispatch, foreign signatures and captured parameters on both targets",async()=>{
    await verifyPass({file:id+".rs"},(src,gen)=>{
        const code=gen(src.replaceAll("OptimizationDiagnosticKind","類別").replaceAll("unpackInlineAsm","內聯").replaceAll("unknown file","🦀"));
        expect(code).toContain("export enum 類別");
        expect(code).toContain(".內聯(di)");
        expect(code).toContain("🦀");
        for(const [from,to] of [
            ["[0; 8]","[0; 7]"],["ranges.len() / 2","ranges.len() / 4"],[".ok()",".err()"],
            ["&mut line","&mut column"],["LLVMRustUnpackOptimizationDiagnostic","LLVMRustUnpackInlineAsmDiagnostic"],
            ["Dk::StackSize","Dk::NotInLLVM"],["StackSize => StackSize","StackSize => InlineAsm"],
            ["pub(crate) use self","use self"],["filename.is_empty()","filename.is_ascii()"],
        ])expect(()=>gen(src.replace(from,to)),from).toThrow();
    },resolve(root,"../rust/library"));
},240_000);

test("string writers include RustString and LLVM generic bodies, imports and Twine callback",()=>{
    const base=read(join(compiler,prefix+"mod.rs")),lib=read(join(compiler,"rustc_llvm/src/lib.rs"));
    const impl=lib.slice(lib.indexOf("impl RustString {"),lib.indexOf("/// Underlying implementation"));
    const uses=base.split("\n").filter(x=>/^use (rustc_llvm::RustString|std::string::FromUtf8Error);$/.test(x)).join("\n");
    function body(name:string){
        const i=base.indexOf("pub(crate) fn "+name+"(");
        expect(i).toBeGreaterThanOrEqual(0);
        return base.slice(i,base.indexOf("\n}",i)+2);
    }
    const src=uses+"\n"+impl+body("build_string");
    for(const name of ["OptimizationDiagnostic.pass_name","OptimizationDiagnostic.filename","OptimizationDiagnostic.message",
        "SrcMgrDiagnostic.message","SrcMgrDiagnostic.buffer","twine_to_string"]){
        const file=join(output,prefix+"mod.build_string."+name+".ts");
        expect(similarity(src+(name==="twine_to_string"?body(name):""),read(file)),name).toBeGreaterThanOrEqual(.60);
    }
});

test("null out pointers and invalid UTF-8 fail, releasing all nested RustString handles",()=>{
    const calls=new Calls();
    for(const [kind,key] of [[Dk.InlineAsm,"null"],[Dk.InlineAsm,"twine"],[Dk.SrcMgr,"source"],[Dk.SrcMgr,"buffer"],[Dk.SrcMgr,"count"],
        [Dk.OptimizationFailure,"value"],[Dk.OptimizationFailure,"name"],[Dk.OptimizationFailure,"message"]] as const){
        calls.invalid=key;
        expect(()=>calls.unpack(kind),key).toThrow();
    }
    expect(calls.sinks.length).toBe(9);
    for(const sink of calls.sinks)expect(()=>write(sink,Uint8Array.of(1),1)).toThrow("expired byte buffer");
});
test("optimization, assembly, fallback and UTF-8 spans agree in JIT and Native",()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-diagnostic-native-"));
    try{
        for(const name of [id+".ts",id+".api.ts"]){
            const {causes,log}=auditProbe(dir,join(output,name));expect(causes,log).toBe(0);
        }
        const entry=join(import.meta.dir,"diagnostic-buffer-aot.ts"),expected=run();
        expect(expected).toBe("迴圈🦀 訊息🙂 指令🦀 錯誤 x🦀中文 5..5 1..5 5..11 錯誤");
        const {probe,causes,log}=buildProbe(dir,entry);expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,entry],[probe]]){
            const result=Bun.spawnSync(cmd,{cwd:dir});
            expect(result.exitCode,result.stderr.toString()).toBe(0);
            expect(result.stdout.toString().trim()).toBe(expected);
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},180_000);

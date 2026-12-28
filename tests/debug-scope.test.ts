import {expect,test} from "bun:test";
import {existsSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {translationIndex} from "../src/main";
import {debugScope} from "../src/debug-scope";
import {hostCfg,rustTokens} from "../src/rust";
import {sourceOptions} from "../src/source-options";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";
import {passSources} from "./pass-sources";

const root=resolve(import.meta.dir,".."),compiler=join(root,"compiler"),out=join(root,"output");
const read=(file:string)=>readFileSync(file,"utf8");
test("recursive scopes, array wrappers, aliases and wide pointers resolve their original dependencies",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-scope-"));
  try{
    const options=sourceOptions(["--compiler-targets","--library="+resolve(root,"../rust/library")]);
    options.crateSources=await passSources(dir);
    for(const arch of ["arm64","x64"]){
      const index=translationIndex(compiler,out,hostCfg(arch,"linux"),options);
      for(const base of ["namespace","utils"]){
        const file=join(compiler,"rustc_codegen_llvm/src/debuginfo/"+base+".rs"),source=read(file),target=index.target(file);
        const resolver=index.resolver(file,target,dep=>{
          const path=index.target(dep);
          if(existsSync(path))return read(path);
        },true);
        const emit=(s:string)=>debugScope(rustTokens(s,true),resolver.recordIndex!);
        const ts=translate(source,target,resolver);
        expect(read(target)).toEndWith(ts);
        expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
        const [old,updated]=base==="utils"?["wide_pointer_kind","指標寬度"]:["mangled_name_of_instance","實例名稱"];
        const renamed=emit(source.replace("fn "+old,"fn "+updated)
          .replace(/\bdef_id\b(?!::)/g,"id2"));
        expect(renamed).toContain("function "+updated);
        expect(renamed).toContain("id2: DefId");
        for(const [from,to] of base==="utils"?[
          ["!cx.tcx.is_reachable","cx.tcx.is_reachable"],["arr.len()","arr.capacity()"],["assert_eq!","assert_ne!"],
          ["ty::Dynamic(..)","ty::Slice(..)"],[".is_sized()",".is_unsized()"],[".types.u8",".types.u16"],
          ["cx.tcx.parent(def_id)","def_id"],[".builder.as_ref()",".builder.take()"],["ty::Str","ty::Bool"]
        ]:[
          ["def_id.krate","another.krate"],["false, &mut output","true, &mut output"],
          ["name_string.len()","name_string.capacity()"],["llvm::FALSE","llvm::TRUE"],
          ["borrow_mut()","borrow()"],["symbol_name(instance)","symbol_name(other)"],["DIB(cx)","DIB(other)"]
        ]){
          expect(source).toContain(from);
          expect(emit(source.replace(from,to)),from).toBeUndefined();
        }
      }
    }
    const bad=sourceOptions(["--compiler-targets","--library="+resolve(root,"../rust/library")]);
    bad.crateSources=await passSources(join(dir,"changed"),"INFO");
    const other=translationIndex(compiler,out,hostCfg("arm64","linux"),bad);
    const file=join(compiler,"rustc_codegen_llvm/src/debuginfo/utils.rs");
    const resolver=other.resolver(file,other.target(file),dep=>{
      const path=other.target(dep);if(existsSync(path))return read(path);
    },true);
    expect(debugScope(rustTokens(read(file),true),resolver.recordIndex!)).toBeUndefined();
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("qualified Unicode names, recursive cache hits and wide pointer diagnostics in JIT and native AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-scope-native-"));
  try{
    const entry=join(import.meta.dir,"debug-scope-aot.ts"),{probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const command of [[process.execPath,"--tsconfig-override=output/tsconfig.json",entry],[probe]]){
      const run=Bun.spawnSync(command,{cwd:root});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

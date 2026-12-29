import {expect,test} from "bun:test";
import {existsSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

test.skipIf(!existsSync("../rust/library/core/src/ops/unsize.rs"))("move-only nested receivers preserve their actual Deref and dispatch in JIT and Native AOT",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-deref-"));
  try{
    const root=join(import.meta.dir,"../compiler"),{targets}=sourceOptions(["--compiler-targets"]);
    const previous=new Map<string,string>();
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),cfg=hostCfg(arch);
      const index=moduleIndex(root,out,cfg,undefined,"../rust/library",undefined,undefined,undefined,undefined,targets);
      const sources=new Map<string,string>(),mismatches=new Map<string,string>();
      for(const backend of ["gcc","cranelift"]){
        const file=join(root,"rustc_codegen_"+backend,"example/arbitrary_self_types_pointers_and_wrappers.rs");
        const source=readFileSync(file,"utf8"),target=index.target(file);
        const run=(rs:string)=>translate(rs,target,index.resolver(file,target,()=>undefined,true));
        const ts=run(source);
        expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
        expect(ts).toContain("return this.v.v.v.i");
        expect(ts).toContain("assert_eq(wpw.wrapper_ptr_wrapper(), 7n);");
        if(previous.has(file))expect(ts).toBe(previous.get(file)!);
        previous.set(file,ts);
        const renamed=run(source.replaceAll("Wrapper","包裝").replaceAll("wrapper_ptr","讀取").replaceAll("wpw","資料"));
        expect(renamed).toContain("包裝(Ptr(Box.new(包裝({ i: 7n }))))");
        expect(renamed).toContain("assert_eq(資料.讀取_wrapper(), 7n);");
        for(const [from,to] of [
          ["&*self.0","&self.0"],["***self","**self"],["ptr_wrapper(), 5","wrapper_ptr(), 5"],
          ["Box::new(6)","Box::new(6u32)"],["Wrapper(7)","Wrapper(2147483648)"],
          ["impl Trait for i32","impl Trait for u32"],["pw.ptr_wrapper(), 5);","pw.ptr_wrapper(), 5); assert_eq!(pw.ptr_wrapper(), 5);"],
          ["fn main()", "impl Trait for i32 {} fn main()"],["struct Wrapper", "static N: i32=0; struct Wrapper"],
          ["DispatchFromDyn<Ptr<U>>","DispatchFromDyn<Wrapper<U>>"],["use std::","use missing::"],
        ]){
          expect(source).toContain(from);
          expect(()=>run(source.replace(from,to))).toThrow(SyntaxError);
        }
        mismatches.set(file,run(source.replace("wpw.wrapper_ptr_wrapper(), 7","wpw.wrapper_ptr_wrapper(), 9")));
        sources.set(file,ts);
        await Bun.write(target,ts);
      }
      await index.writePaths(sources);
      for(const file of sources.keys()){
        const target=index.target(file);
        const {causes,probe,log}=buildProbe(dir,target,join(out,"tsconfig.json"));
        expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,target],[probe]]){
          const run=Bun.spawnSync(cmd,{cwd:out});
          expect(run.exitCode,run.stderr.toString()).toBe(0);
          expect(run.stdout.toString()).toBe("");
        }
        if(file===sources.keys().next().value&&arch==="arm64"){
          // Verify that the table on each receiver determines the result.
          // Only the original i32 impl occurs in the Rust input. A second
          // JS table exercises dispatch at the translated call sites.
          const tables=sources.get(file)!+`
function checkTables() {
    const a = Ptr(Box.new(Wrapper({ i: 3n })));
    const b: Ptr<Wrapper<dynTrait>> = { v: Box.new(Wrapper({ i: 3n })),
        ptr_wrapper(){ return 4n; }, wrapper_ptr, wrapper_ptr_wrapper };
    assert_eq(a.ptr_wrapper(), 3n);
    assert_eq(b.ptr_wrapper(), 4n);
}
checkTables();
`;
          await Bun.write(target,tables);
          const mixed=buildProbe(dir,target,join(out,"tsconfig.json"));
          expect(mixed.causes,mixed.log).toBe(0);
          for(const cmd of [[process.execPath,target],[mixed.probe]]){
            const run=Bun.spawnSync(cmd,{cwd:out});
            expect(run.exitCode,run.stderr.toString()).toBe(0);
          }
          // Sharing a single JS call site across multiple impls is outside
          // the supported Rust subset. Bun AOT currently loses this.v's
          // shape for this additional stress case, so also check it in JIT.
          const sharing=tables.replace("function checkTables()", `
function invoke(p: Ptr<Wrapper<dynTrait>>): i32 { return p.ptr_wrapper(); }
function checkTables()`).replace("a.ptr_wrapper()", "invoke(a)").replace("b.ptr_wrapper()", "invoke(b)");
          await Bun.write(target,sharing);
          const jit=Bun.spawnSync([process.execPath,target],{cwd:out});
          expect(jit.exitCode,jit.stderr.toString()).toBe(0);
        }
        await Bun.write(target,mismatches.get(file)!);
        const mismatch=Bun.spawnSync([process.execPath,target],{cwd:out});
        expect(mismatch.exitCode).not.toBe(0);
        expect(mismatch.stderr.toString()).toContain("assertion failed");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

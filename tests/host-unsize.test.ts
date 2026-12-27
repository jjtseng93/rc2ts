import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

const sample=`
struct Frame<R: ?Sized> { code: u16, payload: R }
trait Read { fn read(&self) -> i32; }
impl Read for i32 { fn read(&self) -> i32 { *self } }
fn main(){
    // Same number, different field addresses 🦀
    let 甲: Frame<i32> = Frame { code: 0, payload: -17 };
    let 乙: Frame<i32> = Frame { code: 1, payload: -17 };
    let p: *const u8 = &甲.payload as *const _ as *const u8;
    let 甲: &Frame<dyn Read> = &甲;
    let q: *const u8 = &甲.payload as *const _ as *const u8;
    assert_eq!(p, q);
    assert_eq!(甲.payload.read(), -17);
    let a: Frame<[u8; 2]> = Frame { code: 2, payload: [4, 42] };
    let s: &Frame<[u8]> = &a;
    assert_eq!(&[4, 42], &s.payload);
}`;

test("nested unsizing keeps dynamic methods and shares actual field storage",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-unsize-"));
  try{
    const root=join(import.meta.dir,"../compiler"),{targets}=sourceOptions(["--compiler-targets"]);
    const previous=new Map<string,string>();
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),index=moduleIndex(root,out,hostCfg(arch),undefined,undefined,undefined,undefined,undefined,undefined,targets);
      const sources=new Map<string,string>();
      for(const backend of ["gcc","cranelift"]){
        const file=join(root,"rustc_codegen_"+backend,"example/dst-field-align.rs");
        const source=readFileSync(file,"utf8"),target=index.target(file);
        const run=(rs:string)=>translate(rs,target,index.resolver(file,target,()=>undefined,true));
        const ts=run(source);
        expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
        expect(ts).toContain("assert_eq(f4.b.b.get(), 17)");
        expect(ts).toContain("let f4: Foo<Foo<dynBar>> = f3");
        expect(ts).toContain("assert_eq(ptr1 === ptr2, true)");
        if(previous.has(file))expect(ts).toBe(previous.get(file)!);
        previous.set(file,ts);
        sources.set(file,ts);
        await Bun.write(target,ts);
        if(backend==="gcc"&&arch==="arm64"){
          for(const [from,to] of [
            ["*self","0"],["impl Read for i32","impl Read for i16"],["payload: R","payload: u32"],
            ["code: 0","code: 65536"],["payload: -17","payload: 1u8"],["&甲.payload","&甲.code"],
            ["&Frame<dyn Read>","&Frame<dyn Missing>"],["as *const _","as *mut _"],
            ["payload.read()","payload.other()"],["[u8; 2]","[u8; 3]"],["&Frame<[u8]>","&Frame<[i8]>"],
            ["let s: &Frame<[u8]> = &a","let s: &Frame<[u8]> = &乙"],["&s.payload","&s.code"],
          ]){
            expect(sample).toContain(from);
            expect(()=>run(sample.replace(from,to))).toThrow(SyntaxError);
          }
          const renamed=run(sample);
          expect(renamed).toContain("assert_eq(甲2.payload.read(), -17)");
          expect(renamed).toContain("🦀");
          await index.writePaths(sources);
          for(const rs of [sample,sample.replace("&甲.payload","&乙.payload"),sample.replace("&[4, 42]","&[4, 41]")]){
            await Bun.write(target,run(rs));
            const result=Bun.spawnSync([process.execPath,target],{cwd:out});
            if(rs===sample)expect(result.exitCode,result.stderr.toString()).toBe(0);
            else{
              expect(result.exitCode).not.toBe(0);
              expect(result.stderr.toString()).toContain("assertion failed");
            }
          }
          await Bun.write(target,ts);
        }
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
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

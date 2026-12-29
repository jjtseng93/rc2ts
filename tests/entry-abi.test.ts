import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {moduleIndex} from "../src/modules";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

const root=resolve(import.meta.dir,"..");
test("an extern C callback is taken from the crate bound by the glob, never a module of the same spelling",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-abi-"));
  try{
    const file=join(dir,"app/src/main.rs"),out=join(dir,"output");
    const provider='pub mod libc { #[link(name="c")] unsafe extern "C" { pub fn printf(fmt:*const i8,...)->i32; } }';
    const program=readFileSync(join(root,"compiler/rustc_codegen_gcc/tests/run/tuple.rs"),"utf8").replaceAll("mini_core","platform");
    await Bun.write(join(dir,"platform/Cargo.toml"),'[package]\nname="platform"\nedition="2024"');
    await Bun.write(join(dir,"app/Cargo.toml"),'[package]\nname="app"\nedition="2024"\n[dependencies]\nplatform={path="../platform"}');
    const render=async(source:string,lib=provider)=>{
      await Bun.write(join(dir,"platform/src/lib.rs"),lib);
      await Bun.write(file,source);
      const m=moduleIndex(dir,out),target=m.target(file);
      const code=translate(source,target,m.resolver(file,target,()=>undefined,true));
      await m.writePaths(new Map([[file,code]]),true);
      return code;
    };
    const result=await render(program);
    expect(result).toContain('from "platform";');
    expect(result).toContain('extern("C", function main(');
    expect(result).toContain("libc.printf(");
    expect(readFileSync(join(out,"platform/src/lib.c.ts"),"utf8")).not.toContain("intrinsics");
    const exposed=await render(program.replace('extern "C" fn main','pub extern "C" fn main'));
    expect(exposed).toContain("export function main(");
    expect(exposed).toContain("libc.start(main);");
    for(const wrong of [provider.replace('"c"','"x"'),provider.replace("i8","u8"),provider.replace("mod libc","mod other")]){
      await expect(render(program,wrong)).rejects.toThrow();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);

test("C entries preserve stdout, explicit exit, return values and signal termination in JIT and Native AOT",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-c-entry-"));
  try{
    for(const [id,status,stdout] of [
      ["abort1",null,""],["abort2",null,""],["custom_abort",42,""],["exit",2,""],["slice",0,"5\n"],["tuple",0,"3\n"]
    ] as const){
      const base="rustc_codegen_gcc/tests/run/"+id;
      const entry=join(root,"output",base+".ts"),ts=readFileSync(entry,"utf8");
      expect(similarity(readFileSync(join(root,"compiler",base+".rs"),"utf8"),ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain('extern("C", function main(');
      const {causes,probe,log}=buildProbe(dir,entry);
      expect(causes,log).toBe(0);
      for(const command of [[process.execPath,entry],[probe]]){
        const p=Bun.spawnSync([...command,"測試🦀"],{cwd:dir});
        if(status!==null)expect(p.exitCode,p.stderr.toString()).toBe(status);
        else if(process.platform==="win32")expect(p.exitCode).toBe(3);
        else expect(p.signalCode,p.stderr.toString()).toBe("SIGABRT");
        expect(p.stdout.toString()).toBe(stdout);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

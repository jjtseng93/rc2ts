import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

async function check(root:string,out:string,file:string,arch:string,stdout:string){
  const index=moduleIndex(root,out,hostCfg(arch).add("test"));
  const input=readFileSync(file,"utf8"),dest=index.target(file);
  const render=(source:string)=>translate(source,dest,index.resolver(file,dest,()=>undefined,true));
  const code=render(input);
  expect(similarity(input,code)).toBeGreaterThanOrEqual(.60);
  expect(code).toContain("await import(");
  await Bun.write(dest,code);
  await index.writePaths(new Map([[file,code]]),true);
  const config=join(out,"tsconfig.json"),caller=join(out,"import.ts");
  const built=buildProbe(out,dest,config);
  expect(built.causes,built.log).toBe(0);
  for(const cmd of [[process.execPath,"--tsconfig-override="+config,dest],[built.probe]]){
    const r=Bun.spawnSync(cmd,{cwd:out});
    expect(r.exitCode,r.stderr.toString()).toBe(0);
    expect(r.stdout.toString()).toBe(stdout);
  }
  await Bun.write(caller,'import "./'+dest.slice(out.length+1,-3)+'";\n');
  const imported=Bun.spawnSync([process.execPath,caller],{cwd:out});
  expect(imported.exitCode,imported.stderr.toString()).toBe(0);
  expect(imported.stdout.toString()).toBe("");
  return render;
}

test("a zero-argument test calls the original public Rust function only on direct execution",async()=>{
  const tmp=mkdtempSync(join(tmpdir(),"rc2ts-forward-"));
  try{
    const root=join(import.meta.dir,"../compiler"),file=join(root,"rustc_middle/src/tests.rs");
    for(const arch of ["arm64","x64"]){
      const render=await check(root,join(tmp,arch),file,arch,"");
      const input=readFileSync(file,"utf8");
      expect(render(input.replace("fn noop", "fn 連結"))).toContain("連結();");
      for(const bad of [
        input.replace("::","::missing::"),input.replace("issue();","issue(1);"),
        input.replace("issue();","issue(); panic!();"),input+input,
      ])expect(()=>render(bad)).toThrow();
    }
  }finally{rmSync(tmp,{recursive:true,force:true});}
},60000);

test("the projected provider retains its body and rejects hidden or incompatible signatures",async()=>{
  const tmp=mkdtempSync(join(tmpdir(),"rc2ts-forward-body-"));
  try{
    const root=join(tmp,"src"),file=join(root,"calls/src/lib.rs");
    const provider=join(root,"event_source/src/lib.rs");
    await Bun.write(join(root,"calls/Cargo.toml"),'[package]\nname="calls"\nedition="2024"\n[dependencies]\nevent_source={path="../event_source"}');
    await Bun.write(join(root,"event_source/Cargo.toml"),'[package]\nname="event_source"\nedition="2024"');
    const id="report_the_result_of_a_completed_task_to_the_terminal";
    const input="#[test] fn log_result() { event_source::"+id+"(); }";
    await Bun.write(file,input);
    await Bun.write(provider,'pub fn '+id+'() { println!("完成🦀"); }');
    await check(root,join(tmp,"good"),file,"arm64","完成🦀\n");
    for(const bad of ["fn "+id+"() {}","pub fn "+id+"(n:u32) {}","pub fn "+id+"() { run(); }"]){
      await Bun.write(provider,bad);
      const index=moduleIndex(root,join(tmp,"bad"),hostCfg().add("test")),dest=index.target(file);
      expect(()=>translate(input,dest,index.resolver(file,dest,()=>undefined,true))).toThrow();
    }
  }finally{rmSync(tmp,{recursive:true,force:true});}
},30000);

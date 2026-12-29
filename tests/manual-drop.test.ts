import {test,expect} from "bun:test";
import {join} from "node:path";
import {mkdtempSync,rmSync,writeFileSync,existsSync,readFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {hostCfg} from "../src/rust";
import {moduleIndex} from "../src/modules";
import {sourceOptions} from "../src/source-options";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {MaybeTempDir,implDrop,implAsRef} from "../output/rustc_data_structures/src/temp_dir";
import type {TempDir} from "../src/manual-drop";

const root=join(import.meta.dir,".."),compiler=join(root,"compiler"),id="rustc_data_structures/src/temp_dir";
const file=join(compiler,id+".rs"),target=join(root,"output",id+".ts"),source=readFileSync(file,"utf8");

// This fixture exercises only the imported surface. Production resolves
// the real source from the checksum-locked registry.
test("manual Drop records preserve bindings and require the cleanup contract",async()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-drop-"));
  try{
    const dep=join(work,"tempfile-3.27.0");
    await Bun.write(join(dep,"Cargo.toml"),'[package]\nname="tempfile"\nversion="3.27.0"\nedition="2021"\n');
    await Bun.write(join(dep,"src/lib.rs"),'mod dir; pub use crate::dir::TempDir;');
    const methods=`
      pub struct TempDir { path: Box<Path>, disable_cleanup: bool }
      impl TempDir{
        pub fn path(&self)->&path::Path{self.path.as_ref()}
        pub fn disable_cleanup(&mut self,disable_cleanup:bool){self.disable_cleanup=disable_cleanup}
        pub fn keep(mut self)->PathBuf{
          self.disable_cleanup(true);mem::replace(&mut self.path,PathBuf::new().into_boxed_path()).into()
        }
      }
      impl Drop for TempDir{
        fn drop(&mut self){if !self.disable_cleanup{let _=remove_dir_all(self.path());}}
      }
    `;
    const {targets}=sourceOptions(["--compiler-targets"]);
    for(const arch of ["arm64","x64","mismatch"]){
      await Bun.write(join(dep,"src/dir.rs"),arch==="mismatch"?methods.replace("cleanup(true)","cleanup(false)"):methods);
      const db=moduleIndex(compiler,work,hostCfg(arch==="x64"?"x64":"arm64"),new Map(),"../rust/library",[dep],undefined,undefined,undefined,targets);
      const dest=db.target(file);
      const render=(s:string)=>translate(s,dest,db.resolver(file,dest,()=>undefined,true));
      if(arch==="mismatch"){
        expect(()=>render(source)).toThrow();
        continue;
      }
      const ts=render(source);
      expect(readFileSync(target,"utf8")).toEndWith(ts);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      if(arch==="x64")continue;
      const alt=render(source.replaceAll("MaybeTempDir","Guard").replaceAll("keep_on_drop","保留").replace("fn new","fn make"));
      expect(alt).toContain("make(dir: TempDir, 保留: bool): Guard");
      expect(alt).toContain("keep: 保留");
      for(const [a,b] of [["if self.keep","if !self.keep"],["&mut self.dir","&mut self.other"],["dir.keep()","dir.close()"],
        ["self.dir.path()","self.dir.keep()"],["ManuallyDrop::new(dir)","ManuallyDrop::new(other)"],["use tempfile::","use local::"]]){
        expect(source).toContain(a);
        expect(()=>render(source.replace(a,b)),a).toThrow();
      }
    }
  }finally{rmSync(work,{recursive:true,force:true});}
},150_000);

test("owned handles can only be moved and taken once, including on errors",()=>{
  class Directory implements TempDir{
    readonly name=mkdtempSync(join(tmpdir(),"rc2ts-📂-"));
    persist=false;
    drops=0;
    constructor(private fail=false){}
    path(){return this.name;}
    keep(){
      if(this.fail)throw Error("cleanup requested");
      this.persist=true;
      return this.name;
    }
    [Symbol.dispose](){
      this.drops++;
      if(!this.persist)rmSync(this.name,{recursive:true});
    }
  }
  for(const [keep,fail] of [[true,false],[false,false],[true,true]]){
    const handle=new Directory(fail);
    try{
      const dir=MaybeTempDir.new(handle,keep);
      expect(()=>MaybeTempDir.new(handle,false)).toThrow("already moved");
      const name=join(implAsRef.as_ref(dir),"🦀測試");
      writeFileSync(name,"hi");
      if(fail)expect(()=>implDrop.drop(dir)).toThrow("cleanup requested");
      else implDrop.drop(dir);
      expect(existsSync(name)).toBe(keep&&!fail);
      expect(()=>implAsRef.as_ref(dir)).toThrow("already taken");
      expect(()=>implDrop.drop(dir)).toThrow("already taken");
      expect(handle.drops).toBe(1);
    }finally{rmSync(handle.name,{recursive:true,force:true});}
  }
});

test("manual Drop keeps or removes a real directory under JIT and native",()=>{
  const work=mkdtempSync(join(tmpdir(),"rc2ts-drop-aot-"));
  try{
    expect(auditProbe(work,target).causes).toBe(0);
    const caller=join(import.meta.dir,"manual-drop-aot.ts"),native=buildProbe(work,caller);
    expect(native.causes,native.log).toBe(0);
    for(const cmd of [[process.execPath,caller],[native.probe]]){
      const run=Bun.spawnSync(cmd,{cwd:work});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString().trim()).toBe("false false 0 1\ntrue true 1 1");
    }
  }finally{rmSync(work,{recursive:true,force:true});}
},150_000);

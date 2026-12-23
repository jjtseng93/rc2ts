import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {hostModule} from "../src/host-module";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";

const root=join(import.meta.dir,"../compiler"),base="rustc_codegen_cranelift/build_system/path";
const file=join(root,base+".rs"),source=readFileSync(file,"utf8");
test("host records preserve constructor fields and exhaustive Unix path joins in native callers",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-host-record-")),out=join(dir,"out");
  try{
    let prev:string|undefined;
    for(const arch of ["arm64","x64"]){
      const index=moduleIndex(root,out,hostCfg(arch)),target=index.target(file);
      const ts=translate(source,target,index.resolver(file,target,()=>undefined,true));
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      if(prev)expect(ts).toBe(prev);
      prev=ts;
      expect(ts).toContain("HostPath as PathBuf");
      expect(ts).toContain("class RelPath");
      expect(ts).toContain("switch (self.base)");
      expect(ts).toContain("dirs.source_dir.join(self.suffix)");
      await Bun.write(target,ts);
      await index.writePaths(new Map([[file,ts]]));
      const {causes,log}=auditProbe(dir,target,join(out,"tsconfig.json"));
      expect(causes,log).toBe(0);
    }
    const caller=join(out,"probe.ts");
    await Bun.write(caller,`
import { Dirs,RelPath } from "./${base}";
import { HostPath as PathBuf } from "@rc2ts/host";
const source=new PathBuf("🌈//原始/./"),build=new PathBuf("/out"),other=new PathBuf("other");
const dirs=new Dirs(source,other,build,other,false);
console.log(RelPath.source("🦀.rs").to_path(dirs).text);
console.log(RelPath.build("../💚.ts").to_path(dirs).text);
console.log(RelPath.source("/absolute").to_path(dirs).text);
console.log(RelPath.build("").to_path(dirs).text);
console.log(source.text,build.text);
`);
    const {probe,causes,log}=buildProbe(dir,caller,join(out,"tsconfig.json"));
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,caller],[probe]]){
      const run=Bun.spawnSync(cmd,{cwd:dir,env:{PATH:dir,HOME:dir,TMPDIR:dir}});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString()).toBe("🌈//原始/./🦀.rs\n/out/../💚.ts\n/absolute\n/out/\n🌈//原始/./ /out\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("host records resolve aliases, visibility and all enum arms before emitting a class",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-host-record-types-")),root=join(dir,"compiler");
  const file=join(root,"demo/src/lib.rs"),out=join(dir,"out");
  const input=source.replaceAll("PathBuf","Location").replace("std::path::Location","std::path::PathBuf as Location")
    .replaceAll("RelPath","Entry").replaceAll("PathBase","Anchor").replaceAll("Dirs","Roots")
    .replaceAll("source_dir","package_dir").replaceAll("source(","load_root(")
    .replace("    Build,","    Build,\n    Bundle,")
    .replace("match self.base {","match self.base {\n    Anchor::Bundle => dirs.dist_dir.join(self.suffix),");
  try{
    await Bun.write(join(root,"demo/Cargo.toml"),'[package]\nname="demo"\nedition="2021"\n');
    async function candidate(src:string,flags=hostCfg()){
      await Bun.write(file,src);
      const index=moduleIndex(root,out,flags),resolver=index.resolver(file,index.target(file),()=>undefined,true);
      return hostModule(rustTokens(src,"docs"),resolver.recordIndex!,flags);
    }
    const ts=await candidate(input);
    expect(similarity(input,ts!)).toBeGreaterThanOrEqual(.6);
    expect(ts).toContain("HostPath as Location");
    expect(ts).toContain("case Anchor.Bundle: return dirs.dist_dir.join(self.suffix);");
    expect(ts).toContain("public static load_root(");
    expect(await candidate(input,hostCfg("x64","windows"))).toBeUndefined();
    for(const invalid of [
      input.replace("std::path::PathBuf","std::path::Path"),
      input.replace("pub(crate) package_dir","package_dir"),
      input.replace("pub(crate) const fn load_root","pub(crate) unsafe fn load_root"),
      input.replace("Anchor::Bundle =>","Anchor::Build =>"),
      input.replace("    Bundle,","    Bundle,\n    Unknown,"),
      input.replace("Anchor::Source, suffix","Anchor::Source"),
      input.replace("Anchor::Source, suffix","Anchor::Source, suffix, suffix"),
      input.replace("fn load_root(suffix: &'static str)","fn load_root(suffix: &str)"),
      input.replace("dirs.dist_dir.join","dirs.missing.join"),
      input.replace("self.suffix),","dirs.frozen),"),
      input.replace("#[doc(hidden)]","#[repr(u8)]"),
      input+"\npub fn unknown() { unimplemented!(); }",
    ])expect(await candidate(invalid)).toBeUndefined();
  }finally{rmSync(dir,{recursive:true,force:true});}
});

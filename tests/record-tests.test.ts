import {expect,test} from "bun:test";
import {existsSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

const root=join(import.meta.dir,".."),path="rustc_target/src/spec/base/apple/tests";

test("module factories, projected fields, borrowed arrays and parsed records run their upstream assertions",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-target-tests-"));
  try{
    const entry=join(root,"output",path+".ts");
    const rs=readFileSync(join(root,"compiler",path+".rs"),"utf8"),ts=readFileSync(entry,"utf8");
    expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
    expect(ts.match(/\.target\(\)/g)?.length).toBe(rs.match(/::target\(\)/g)?.length);
    expect(ts).toContain("for (const target of all_sim_targets)");
    expect(ts).toContain("target.options.link_env_remove");
    expect(ts).toContain("OSVersion.from_str");
    const {causes,log,probe}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const args of [[process.execPath,entry],[probe]]){
      const p=Bun.spawnSync(args,{cwd:root});
      expect(p.exitCode,p.stderr.toString()).toBe(0);
      expect(p.stdout.toString()).toBe("");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);

const parent=`use std::num::ParseIntError;
use std::str::FromStr;
#[derive(PartialEq,Debug)]
pub struct Pair { pub left: u32, pub right: u8 }
impl FromStr for Pair {
    type Err = ParseIntError;
    fn from_str(input: &str) -> Result<Self, ParseIntError> {
        if let Some((a,b)) = input.split_once('🦀') {
            Ok(Self { right: b.parse()?, left: a.parse()? })
        } else {
            Ok(Self { left: input.parse()?, right: 0 })
        }
    }
}
impl Pair {
    pub fn make(left: u32, right: u8) -> Self { Self { left, right } }
}
#[cfg(test)] mod checks;`;
const child=`use super::Pair as PairView;

#[test]
fn split() {
    assert_eq!("10🦀2".parse(),Ok(PairView::make(10,2)));
    assert_eq!("42".parse(),Ok(PairView::make(42,0)));
}`;
test.skipIf(!existsSync("../rust/library/core/src/str/traits.rs"))("parse tests require a real exported factory and compare every derived field",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-parse-tests-"));
  try{
    const src=join(dir,"src"),out=join(dir,"out"),lib=join(src,"demo/src/lib.rs"),file=join(src,"demo/src/checks.rs");
    await Bun.write(join(src,"demo/Cargo.toml"),'[package]\nname="demo"\nedition="2024"\n');
    await Bun.write(lib,parent);await Bun.write(file,child);
    const index=moduleIndex(src,out,undefined,undefined,"../rust/library",undefined,undefined,undefined,undefined,
      {tests:true});
    const provider=index.target(lib),entry=index.target(file);
    const code=translate(parent,provider,index.resolver(lib,provider,()=>undefined,true));
    const run=(rs:string,mod=code)=>translate(rs,entry,index.resolver(file,entry,f=>f===lib?mod:undefined,true));
    const ts=run(child);
    expect(ts).toContain("a.left === b.left && a.right === b.right");
    expect(ts).toContain("Pair as PairView");
    expect(()=>run(child,"")).toThrow();
    const withTemplate=code+'\nfunction describe(label:string){return `test-${label}`;}';
    expect(run(child,withTemplate)).toBe(ts);
    expect(()=>run(child,withTemplate.replace("${label}","${label.toUpperCase()}"))).toThrow();
    expect(()=>run(child,code.replace("static make(","static gone("))).toThrow();
    expect(()=>run(child.replace("10,2","10,256"))).toThrow();
    expect(()=>run(child.replace("10,2","10"))).toThrow();
    expect(()=>run(child.replace("::make","::other"))).toThrow();
    await Bun.write(provider,code);
    await index.writePaths(new Map([[file,ts],[lib,code]]));
    for(const source of [child,child.replace("10,2","10,3"),child.replace("10🦀2","10🦀256")]){
      await Bun.write(entry,run(source));
      const p=Bun.spawnSync([process.execPath,entry],{cwd:out});
      if(source===child)expect(p.exitCode,p.stderr.toString()).toBe(0);
      else{
        expect(p.exitCode).not.toBe(0);
        expect(p.stderr.toString()).toContain("assertion failed");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);

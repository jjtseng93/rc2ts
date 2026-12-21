import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {unitMethods} from "../src/unit-methods";
import {cases} from "../src/flow";
import {similarity} from "../src/similarity";
import {buildProbe} from "./native-audit";

test("unit methods preserve the MIR level and objective of every optimization mode",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-cases-")),out=join(dir,"out");
  try{
    const root=join(import.meta.dir,"../compiler"),file=join(root,"rustc_mir_transform/src/pass_manager.rs");
    const index=moduleIndex(root,out),entry=index.target(file);
    const ctx=index.resolver(file,entry,()=>undefined,true).recordIndex!();
    const p=unitMethods(ctx.scope.find(["OptLevel"])!);
    expect(similarity(p.source,p.ts)).toBeGreaterThanOrEqual(.6);
    expect([...p.ops]).toEqual([["mir_opt_level","usize"],["objective","OptimizationObjective"]]);
    expect(p.ts).toContain("[OptLevel.More, OptLevel.Aggressive, OptimizationObjective.Speed]");
    expect(p.source).not.toContain("Lto");
    const code=p.ts+`
for(const level of [OptLevel.No,OptLevel.Less,OptLevel.More,OptLevel.Aggressive,OptLevel.Size,OptLevel.SizeMin]){
  console.log(level.mir_opt_level(),level.objective());
}
`;
    await Bun.write(entry,code);
    await index.writePaths(new Map([[file,code]]));
    const {probe,causes,log}=buildProbe(dir,entry,join(out,"tsconfig.json"));
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const run=Bun.spawnSync(cmd,{cwd:dir});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString()).toBe("1 0\n2 1\n2 2\n2 2\n2 3\n2 3\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

const model=`
#[derive(Clone,Copy)]
pub enum Light { Red, Amber, Green }

impl Light {
    pub fn count(&self)->u8 {
        match self {
            Self::Red => 0,
            Light::Amber | Light::Green => 9,
        }
    }
    pub fn action(&self)->Signal {
        match self {
            Self::Green => Signal::Go,
            _ => Signal::Stop,
        }
    }
}
#[derive(Copy,Clone)]
pub enum Signal { Stop, Go }
`;
test("unit matches validate receiver identity, coverage, arity and scalar ranges",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-light-")),root=join(dir,"in"),file=join(root,"lamp/src/lib.rs");
  try{
    await Bun.write(join(root,"lamp/Cargo.toml"),'[package]\nname="lamp"\nedition="2024"\n');
    const project=async(source:string)=>{
      await Bun.write(file,source);
      const index=moduleIndex(root,join(dir,"out"));
      const ctx=index.resolver(file,index.target(file),()=>undefined,true).recordIndex!();
      return unitMethods(ctx.scope.find(["Light"])!);
    };
    expect((await project(model)).ts).toContain("[Light.Amber, Light.Green, 9]");
    for(const [from,to] of [
      ["Light::Amber","Signal::Amber"],[" | Light::Green",""],["Light::Green","Light::Red"],
      ["_ => Signal::Stop,","_ => Signal::Stop, Self::Red=>Signal::Stop,"],
      ["Signal::Stop","Signal::Wait"],["=> 9","=> 256"],["=> 9","=> run()"],["Red,","Red(u8),"],
      ["&self","&mut self"],["Clone,Copy","Clone"],["Light { Red","Light { Red=1"],
    ])await expect(project(model.replace(from,to))).rejects.toThrow();
    const x={},y={};
    expect(cases(x,[[x,y,0]],99)).toBe(0);
    expect(cases({},[[x,1]],0)).toBe(0);
    expect(()=>cases(y,[[x,0]])).toThrow();
  }finally{rmSync(dir,{recursive:true,force:true});}
});

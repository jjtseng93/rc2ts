import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {bodyModule} from "../src/body-emitter";
import {hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";

const utils=readFileSync(join(import.meta.dir,"../compiler/rustc_codegen_gcc/build_system/src/utils.rs"),"utf8");
const source=utils.slice(utils.indexOf("pub fn show_help_with_indent"),utils.indexOf("#[cfg(test)]"));
const consumer=`
pub fn help(commands:Vec<(String,&str)>,add_help:bool) {
    crate::utils::show_help_with_indent(commands,add_help);
}
`;
async function setup(dir:string,arch="arm64",rust=consumer){
  const base=join(dir,"sample"),out=join(dir,"out",arch);
  const file=join(base,"src/cli.rs");
  await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
  await Bun.write(join(base,"src/lib.rs"),"pub mod utils; pub mod cli;");
  await Bun.write(join(base,"src/utils.rs"),utils);
  await Bun.write(file,rust);
  const idx=moduleIndex(base,out,hostCfg(arch,"linux"));
  const target=idx.target(file),config=join(out,"tsconfig.json"),entry=join(out,"main.ts");
  const emit=(source=rust)=>{
    const resolver=idx.resolver(file,target,()=>undefined,true);
    return bodyModule(rustTokens(source,true),resolver.recordIndex!(),resolver);
  };
  return {idx,target,config,entry,out,file,emit};
}

test("the compiler's help formatter is an executable, source-backed dependency in both configurations",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-help-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {idx,target,config,entry,out,file,emit}=await setup(dir,arch);
      const ts=emit();
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[file,ts]]));
      const provider=join(out,"src/utils.fn.show_help_with_indent.ts");
      const code=await Bun.file(provider).text();
      expect(similarity(source,code)).toBeGreaterThanOrEqual(.6);
      expect(code).toContain(".sort_unstable_by(");
      expect(code).toContain(".map(([name]) => ");
      expect(code).toContain("for (let [name, doc] of commands)");
      expect(code).toContain('console.log(`    ${name}${spacing}: ${doc}`)');
      expect(code).not.toContain("run_command");
      await Bun.write(entry,`
import {help} from "./src/cli";
help([["🦀","crab"],["\\ue000","private"],["abc","first"]],true);
help([["x","only"]],false);
try { help([],false); } catch { console.log("empty"); }
`);
      for(const f of [provider,target]){
        const a=auditProbe(dir,f,config);
        expect(a.causes,a.log).toBe(0);
      }
      const build=buildProbe(dir,entry,config);
      expect(build.causes,build.log).toBe(0);
      for(const args of [[process.execPath,entry],[build.probe]]){
        const result=Bun.spawnSync(args,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe(
          "    abc    : first\n    \ue000    : private\n    🦀   : crab\n    --help : Show this help\n    x : only\nempty\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("consume extrema once, preserve tie order, escape literal template syntax and reject invalid Ord",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-extrema-"));
  const rust=`
pub fn min(values:&[u64])->Option<u64>{values.iter().copied().min()}
pub fn max(values:&[u64])->Option<u64>{values.iter().copied().max()}
pub fn pick(values:Vec<(String,usize)>)->usize {
    let (_, selected) = values.into_iter().max_by(|(a,_),(b,_)| a.cmp(b)).unwrap();
    selected
}
pub fn sorted(mut values:Vec<(String,usize)>)->Vec<(String,usize)>{
    values.sort_by(|a,b| a.0.cmp(&b.0));
    values
}
pub fn print(name:&str){println!(r#"\` \\ \${{raw}} {name}"#);}
`;
  try{
    const {idx,target,config,entry,out,file,emit}=await setup(dir,"arm64",rust);
    for(const bad of [
      "fn bad(v:Vec<String>){v.sort_by(|a,b|a.cmp(b));}",
      "fn bad(mut v:Vec<String>){v.sort_by(|a,b|0);}",
      "fn bad(mut v:Vec<String>){v.sort_by(|a,b|a.cmp(0));}",
      "fn bad(v:&[f64]){v.iter().max();}",
      "fn bad(v:Vec<(String,usize)>){v.into_iter().min();}",
      "fn bad(v:Vec<usize>){v.into_iter().max_by(|a,b|a==b);}",
    ])expect(()=>emit(bad),bad).toThrow();
    const ts=emit();
    await Bun.write(target,ts);
    await idx.writePaths(new Map([[file,ts]]));
    await Bun.write(entry,`
import {min,max,pick,sorted,print} from "./src/cli";
console.log(String(min([9007199254740993n,9007199254740992n])),String(max([9007199254740993n,9007199254740992n])),min([]));
console.log(pick([["b",1],["b",2],["a",3]]));
for(const [_,v] of sorted([["b",1],["b",2],["a",3]]))console.log(v);
print("🦀");
`);
    const build=buildProbe(dir,entry,config);
    expect(build.causes,build.log).toBe(0);
    for(const args of [[process.execPath,entry],[build.probe]]){
      const result=Bun.spawnSync(args,{cwd:out});
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString()).toBe("9007199254740992 9007199254740993 null\n2\n3\n1\n2\n` \\ ${raw} 🦀\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},45000);

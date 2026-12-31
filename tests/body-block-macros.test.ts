import {expect,test} from "bun:test";
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";
function fixture(dir:string,source:string,arch="arm64"){
  const base=join(dir,"sample"),src=join(base,"src"),out=join(dir,"out",arch);
  mkdirSync(src,{recursive:true});
  writeFileSync(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n');
  const file=join(src,"lib.rs");
  writeFileSync(file,source);
  const idx=moduleIndex(base,out,hostCfg(arch,"linux")),target=idx.target(file);
  const r=idx.resolver(file,target,()=>undefined,true);
  const ts=bodyModule(rustTokens(source,true),r.recordIndex!(),r);
  return {idx,out,file,target,ts};
}
const sample=`
pub fn accept(n:i32, allowed:bool, image:Option<i32>)->Result<i32,String>{
    macro_rules! require {
        ($valid:expr,$($detail:tt)*) => {
            if !$valid { return Err(format!($($detail)*)); }
        }
    }
    macro_rules! check_shape {
        ($value:expr,$pattern:pat,$($explain:tt)*) => {
            if !matches!($value,$pattern) { return Err(format!($($explain)*)); }
        };
    }
    macro_rules! reject {
        ($value:expr) => { if $value == n { return Err(format!("collision")); } }
    }
    require!(n>0 && allowed, "denied {}", n);
    check_shape!(image,Some(1)|Some(2),"unsupported");
    if n<10 { reject!(2+3); }
    Ok(n)
}
fn record(log:&mut Vec<i32>, n:i32)->i32{log.push(n);n}
pub fn lazy(n:i32,log:&mut Vec<i32>)->Result<(),String>{
    macro_rules! check { ($ok:expr,$($msg:tt)*)=>{ if !$ok {return Err(format!($($msg)*));} } }
    check!(n>0,"{}",record(log,n));
    Ok(())
}
pub fn delayed(n:i32, log:&mut Vec<i32>)->Result<i32,String>{
    let limit=n;
    macro_rules! require_limit {
        ($v:expr)=>{ if $v<=limit {return Err(format!("below {}",limit));} }
    }
    let validate=|v| -> Result<i32,String> { require_limit!(v); Ok(v) };
    let limit=0i32;
    if n>1 {validate(record(log,n+1))} else {validate(record(log,n-1))}
}`;
test("block macros group expression arguments and return from the selected branch",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-block-rule-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {idx,out,file,target,ts}=fixture(dir,sample,arch);
      expect(ts).toContain("&& allowed");
      expect(ts).toContain("return Err(");
      await Bun.write(target,ts);await idx.writePaths(new Map([[file,ts]]));
      const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
      await Bun.write(main,`import {accept,lazy,delayed} from "./src/lib";
function run(n:number,ok:boolean,value:number|null){
  const result=accept(n,ok,value);
  console.log(result.ok?result.value:result.error);
}
run(2,false,1);run(-1,true,1);run(3,true,null);run(5,true,2);run(6,true,1);
const log:number[]=[];
lazy(7,log);lazy(-9,log);
const passed=delayed(8,log),failed=delayed(1,log);
console.log(passed.ok?passed.value:passed.error,failed.ok?failed.value:failed.error);
console.log(log.join(","));`);
      expect(auditProbe(dir,target,cfg).causes).toBe(0);
      const {causes,probe,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const result=Bun.spawnSync(cmd,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe("denied 2\ndenied -1\nunsupported\ncollision\n6\n9 below 1\n-9,9,0\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},45000);
test("block rules reject later shadows, wrong fragments, nested declarations and recursion",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-block-rule-negative-"));
  try{
    for(const bad of [
      'fn bad(){let f=|x|x;f(1u8);f(2u16);}',
      'fn bad(){let f=|x|x;f(&1u8);f(2u8);}',
      'fn bad(){let f=|x|x;}',
      'fn bad(){let f=|x|x;let g=f;g(2u8);}',
      'fn bad(){let f=|x|x;f(f(2u8));}',
      'fn bad(){let f=|x| -> u8 {later!(x)};macro_rules! later{($e:expr)=>{$e}}f(2u8);}',
      sample.replace("if n<10 {","if n<10 { let n=7;"),
      sample.replace("require!(n>0","let Err=3;require!(n>0"),
      sample.replace("require!(n>0 && allowed,","require!(n+,"),
      sample.replace("if !$valid","let flag=false; if !$valid"),
      sample.replace("if !$valid","if !$other"),
      sample.replace("$valid:expr","$valid:pat"),
      sample.replace("if n<10 { reject!(2+3); }",""),
      sample.replace("macro_rules! require","#[unknown] macro_rules! require"),
      sample.replace("require!(n>0","require!(3,"),
      'pub fn f(){macro_rules! r{($n:ident)=>{$n!($n)}}r!(r);}',
      'pub fn f(){okay!();macro_rules! okay{()=>{true}}}',
      'pub fn f(){macro_rules! okay{()=>{true}}{macro_rules! okay{()=>{false}}okay!();}okay!();}',
    ])expect(()=>fixture(dir,bad),bad).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

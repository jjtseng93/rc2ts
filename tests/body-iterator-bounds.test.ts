import {expect,test} from "bun:test";
import {mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";
const source=`
pub fn forward(xs:&[i32]) -> impl Iterator<Item=i32> + '_ { xs.iter().copied().map(|x| x + 1) }
pub fn backward(xs:&[i32]) -> impl DoubleEndedIterator<Item=&i32> + ExactSizeIterator { xs.iter() }
pub fn first<I: Iterator<Item=i32>>(mut it:I) -> i32 { it.next().unwrap_or(0) }
pub fn last<I>(mut it:I) -> i32 where I: DoubleEndedIterator<Item=i32> + ExactSizeIterator { it.next_back().unwrap_or(0) }
pub fn total(it:impl IntoIterator<Item=i32>) -> i32 { it.into_iter().fold(0,|s,x| s+x) }
pub fn sum<I>(it:I)->i32 where I: IntoIterator<Item=i32> { let mut s = 0;for x in it {s+=x;}s }
pub fn count(it:impl Iterator<Item=i32>) -> usize { it.count() }
pub fn demo(xs:&[i32])->i32{
    let a=first(forward(xs));
    let b=last(backward(xs).copied());
    let c=total([1,2,3]);
    let d=total(forward(xs));
    let e = sum([5,6]);
    let f = sum(forward(xs));
    a+b+c+d+e+f
}
`;
function fixture(dir:string,rs:string,arch="arm64"){
  const root=join(dir,"root"),out=join(dir,arch),file=join(root,"lib.rs");
  writeFileSync(join(root,"Cargo.toml"),'[package]\nname="test_iter"\nedition="2024"\n[lib]\npath="lib.rs"\n');
  writeFileSync(file,rs);
  const index=moduleIndex(root,out,hostCfg(arch,"linux")),dest=index.target(file);
  const resolve=index.resolver(file,dest,()=>undefined,true);
  return {ts:bodyModule(rustTokens(rs,true),resolve.recordIndex!(),resolve),dest,index,file,out};
}

test("Iterator and IntoIterator bounds retain the exposed methods on mixed callers",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-iterator-bounds-"));
  try{
    await Bun.write(join(dir,"root/lib.rs"),"");
    for(const arch of ["arm64","x64"]){
      const {ts,dest,index,file,out}=fixture(dir,source,arch);
      expect(ts).toContain("I extends Iterator<i32>");
      expect(ts).toContain("I extends DoubleEndedIterator<i32, true>");
      expect(ts).toContain("it.into_iter().fold(");
      expect(ts).toContain("sum(IntoIterator.cursor(forward(xs)))");
      expect(ts).toContain("for (let x of it)");
      await Bun.write(dest,ts);
      await index.writePaths(new Map([[file,ts]]));
      const entry=join(out,"main.ts"),config=join(out,"tsconfig.json");
      await Bun.write(entry,`
import {demo,count,forward,total,first} from "./lib";
import {IntoIterator} from "@rc2ts/std-iter";
console.log(demo([4,6]),demo([]),count(forward([1,2])),total(IntoIterator.from([1,7])));
const seq=forward([10,20,30]);
console.log(first(seq),first(seq),total(IntoIterator.cursor(seq)),count(seq));
`);
      const audit=auditProbe(dir,dest,config);
      expect(audit.causes,audit.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,entry,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("52 17 2 8\n11 21 31 0\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);
test("opaque iterator bounds reject weaker capabilities, incompatible items, and shadowing",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-iterator-errors-"));
  try{
    await Bun.write(join(dir,"root/lib.rs"),"");
    for(const bad of [
      "fn f(it:impl Iterator<Item=i32>)->usize{it.len()}",
      "fn f(it:impl Iterator<Item=i32>)->i32{it.next().unwrap_or(0)}",
      "fn f(mut it:impl Iterator<Item=i32>)->i32{it.next_back().unwrap_or(0)}",
      "fn f()->impl Iterator<Item=i32>{[1,2]}",
      "fn f(x:&[i32])->impl Iterator<Item=i32> + '_ {x.iter()}",
      "fn f(x:&[i32])->impl ExactSizeIterator<Item=i32> + '_ {x.iter().copied().filter(|n| *n>0)}",
      "fn f(_:impl Iterator<Item=Option<i32>>){}",
      "fn f(_:impl Iterator<Item=i32>+Unknown){}",
      "fn f<I:IntoIterator<Item=i32>>(it:I)->I{it}",
      "fn f<I:Iterator<Item=i32>>(_:I){} fn g(){ f([1,2]); }",
      "fn f<I:IntoIterator<Item=i32>>(_:I){} fn g(x:&[i32]){ f(x); }",
      "fn f(_:impl Iterator<Item=i32>){} fn g(x:&[bool]){ f(x.iter().copied()); }",
      "fn f<I:Iterator<Item=i32>>(_:I){} fn g(x:&[i32]){ f(x.iter()); }",
      "struct Iterator; fn f(_:impl Iterator<Item=i32>){}",
      "fn f(_:impl other::Iterator<Item=i32>){}",
    ])expect(()=>fixture(dir,bad),bad).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("an imported method's opaque return supplies its cursor type in the declaration only",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-iterator-input-"));
  try{
    const root=join(dir,"root"),out=join(dir,"out"),file=join(root,"count.rs");
    const rs="use crate::model::Input; pub fn count(input:&Input)->usize { input.items().count() }";
    await Bun.write(join(root,"Cargo.toml"),'[package]\nname="test_iter"\nedition="2021"\n[lib]\npath="lib.rs"\n');
    await Bun.write(join(root,"lib.rs"),"pub mod model; pub mod count;");
    await Bun.write(join(root,"model.rs"),"pub struct Input; impl Input {pub fn items(&self)->impl Iterator<Item=i32>{ (1..4) }}");
    await Bun.write(file,rs);
    const index=moduleIndex(root,out),target=index.target(file);
    const resolve=index.resolver(file,target,()=>undefined,true);
    const ts=bodyModule(rustTokens(rs,true),resolve.recordIndex!(),resolve);
    expect(ts).toContain("input.items().count()");
    expect(ts).not.toContain("@rc2ts/std-iter");
    await Bun.write(target,ts);
    await index.writePaths(new Map([[file,ts]]));
    const config=join(out,"tsconfig.json");
    expect((await Bun.file(config).json()).compilerOptions.paths["@rc2ts/std-iter"]).toBeDefined();
    const audit=auditProbe(dir,target,config);
    expect(audit.causes,audit.log).toBe(0);
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);

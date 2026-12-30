import {expect,test} from "bun:test";
import {mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";
import {translateTree} from "../src/main";
import {similarity} from "../src/similarity";
const source=`
pub fn score(n:i32)->i32 {
    let a = count(n);
    fn count(n:i32)->i32 {
        if n<=0 {return 0;}
        n + step(n-1)
    }
    fn step(x:i32)->i32{count(x)}
    let m = {
        fn count(x:i32)->i32{x+3}
        count(n)
    };
    fn id<T>(x:T)->T{x}
    a + m + count(id(3))
}
pub fn wrapped(n:i32)->i32 {
    fn score(n:i32)->i32{n*2}
    score(n)
}

pub fn checksum_with_constant(values:&[i32])->i32 {
    const INITIAL: i32=7;
    const STEP: i32=INITIAL+5;
    #[inline]
    fn update(previous:i32,current:i32)->i32 {
        previous + current * STEP
    }
    let mut checksum=INITIAL;
    for value in values {checksum=update(checksum,*value);}
    checksum
}
pub fn flags(n:i32)->i32 {
    const YES: i32=1;
    match n {YES=>12,_=>42}
}
`;
function fixture(dir:string,rs:string,arch="arm64"){
  const root=join(dir,"root"),out=join(dir,arch),file=join(root,"lib.rs");
  writeFileSync(join(root,"Cargo.toml"),'[package]\nname="test_block"\nedition="2024"\n[lib]\npath="lib.rs"\n');
  writeFileSync(file,rs);
  const index=moduleIndex(root,out,hostCfg(arch,"linux")),dest=index.target(file);
  const resolve=index.resolver(file,dest,()=>undefined,true);
  return {ts:bodyModule(rustTokens(rs,true),resolve.recordIndex!(),resolve),dest,index,file,out};
}

test("block functions resolve forward and recursive calls without capturing locals",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-block-functions-"));
  try{
    await Bun.write(join(dir,"root/lib.rs"),"");
    for(const arch of ["arm64","x64"]){
      const {ts,out,file,dest}=fixture(dir,source,arch);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts.indexOf("let a = count(n)")).toBeLessThan(ts.indexOf("function count("));
      expect(ts).toContain("function id<T>(x: T): T");
      expect(ts).toContain("const STEP: i32 = INITIAL + 5;");
      expect(ts).toContain("case YES:");
      expect(await translateTree(join(dir,"root"),out,arch)).toEqual({written:1,errors:[]});
      expect(await Bun.file(dest).text()).toContain(ts);
      const config=join(out,"tsconfig.json"),entry=join(out,"main.ts");
      await Bun.write(entry,`
import {score,wrapped,checksum_with_constant,flags} from "./lib";
console.log(score(8),score(0),wrapped(7),checksum_with_constant([2,3]),flags(1),flags(3));
`);
      const audit=auditProbe(dir,dest,config);
      expect(audit.causes,audit.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,entry,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("53 9 14 67 12 42\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);
test("local items have independent bindings and cannot escape or capture the enclosing parameters",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-block-reject-"));
  try{
    await Bun.write(join(dir,"root/lib.rs"),"");
    for(const bad of [
      "fn f(x:i32)->i32 { fn g()->i32 { x } g() }",
      "fn f<T>(x:T)->T { fn g(y:T)->T { y } g(x) }",
      "fn f()->i32 { { fn hidden()->i32{7} } hidden() }",
      "fn f(){ fn bad()->bool {42} }",
      "fn f(){ fn g(){} fn g(){} }",
      "fn f(){ #[unknown] fn g(){} }",
      "fn f(){ fn g(&self){} }",
      "fn f(){ const K:i32=2; K=3; }",
      "fn f(){ const K:i32=2; fn K(){} }",
      "fn f(x:i32){ const K:i32=x; }",
      "fn f(){ const K:i32=K; }",
      "fn f(){ let k=K; const K:i32=1; }",
      "fn f()->i32 { { const K:i32=1; } K }",
      "pub struct Unbound<'a> { value: u32 }",
      "struct Cell { value:u32 } fn bump(x:&mut Cell){x.value+=1;} fn f(mut x:Cell){ bump(x); }",
    ])expect(()=>fixture(dir,bad),bad).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

const variants=`
pub enum Direction { East, West, North, South }
pub fn turn(x:Direction)->Direction {
    let back = match x { East => West, West => East, North=>South, South=>North };
    use Direction::*;
    back
}
pub fn to_angle(x:Direction)->i32 {
    use self::Direction::{East as Sunrise, West as Sunset, North, South};
    fn a(x: Direction)->i32 {
        match x {Sunrise=>90,South=>180,Sunset=>270,North=>0}
    }
    a(x)
}
pub enum Reading { Idle, Level(i32), Range { lower:i32, upper:i32 } }
pub fn new_reading(x:i32)->Reading {
    use Reading::{Level as One,Range,Idle};
    if x>0 { One(x) } else if x<0 { Range {lower:x,upper:0} } else {Idle}
}
pub fn measure(r:Reading)->i32 {
    use Reading::*;
    match r {Idle=>0,Level(x)=>x,Range{lower,upper}=>upper-lower}
}
`;
test("block use resolves explicit, grouped and glob variants before calls and patterns",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-block-use-"));
  try{
    await Bun.write(join(dir,"root/lib.rs"),"");
    for(const arch of ["arm64","x64"]){
      const {ts,out,file,dest,index}=fixture(dir,variants,arch);
      expect(ts).toContain("const { East: Sunrise, West: Sunset, North, South } = Direction;");
      expect(ts).toContain("const { Level: One, Range, Idle } = Reading;");
      expect(ts).toContain("case Sunrise:");
      await Bun.write(dest,ts);
      await index.writePaths(new Map([[file,ts]]));
      const config=join(out,"tsconfig.json"),entry=join(out,"main.ts");
      await Bun.write(entry,`import {turn, Direction, to_angle, new_reading, measure} from "./lib";
console.log(to_angle(turn(Direction.North)), to_angle(turn(Direction.West)), measure(new_reading(-8)),
  measure(new_reading(7)), measure(new_reading(0)));`);
      const audit=auditProbe(dir,dest,config);
      expect(audit.causes,audit.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,entry,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("180 90 8 7 0\n");
      }
    }
    const prelude="pub enum A { Hi, Lo } pub enum B { Hi, Lo } ";
    for(const bad of [
      "fn f()->A {use B::Hi; Hi}",
      "fn f()->A {use A::Missing; A::Lo}",
      "fn f()->A {use A::*; use B::*; Hi}",
      "fn f()->A {use A::Hi; use B::Hi; Hi}",
      "fn f()->A {{use A::Hi;} Hi}",
      "fn f(x:A)->A {use A::*; match x {Hi=>Lo}}",
      "fn f(x:A)->A {use B::*; match x {Hi=>A::Lo, Lo=>A::Hi}}",
      "fn f()->A {use A::Hi; Hi(4)}",
    ])expect(()=>fixture(dir,prelude+bad),bad).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);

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
    ])expect(()=>fixture(dir,bad),bad).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

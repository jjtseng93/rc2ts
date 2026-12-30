import {expect,test} from "bun:test";
import {mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";
const source=`
pub fn failure(mode:i32, label:&str) -> i32 {
    match mode {
        0=>panic!(),
        1=>panic!("bad {label}: {{ {mode:?} }}"),
        2=>unreachable!("value {}",mode),
        3=>todo!("add {mode}"),
        4=>unimplemented!(),
        _=>mode,
    }
}
pub fn demand(x:Option<i32>,label:&str)->i32{
    let Some(y)=x else {panic!("missing {label}");};
    y
}
fn expensive()->i32 { panic!("unexpected"); }
pub fn ensure_valid(y:i32) {
   assert!(y>0,"nonpositive: {y}");
   debug_assert!(y!=1);
   debug_assert_eq!(y,4);
   debug_assert_ne!(y,3,"{}: {}",y,expensive());
   assert_ne!(y,5);
   assert_eq!(y,4,"must be four");
}
pub fn render(x:u32,label:&str){
  print!("{{");
  println!("{label} {x:02x} {0} {0}}}",1);
  eprint!("{}",x);
  eprintln!(" {label:?}");
}
pub fn check(x:Option<i32>) {
    assert_matches!(x, Some(_));
    debug_assert_matches!(x, Some(32));
}
fn mark(x:i32)->i32 { print!("{}",x); x }
pub fn order() {
    println!(" {b}/{a}/{b}",a=mark(1),b=mark(2));
    debug_assert_eq!(mark(3),mark(3),"{}",expensive());
    println!();
}
`;
function fixture(dir:string,rs:string,arch="arm64"){
  const root=join(dir,"root"),out=join(dir,arch),file=join(root,"lib.rs");
  writeFileSync(join(root,"Cargo.toml"),'[package]\nname="test_assert"\nedition="2024"\n[lib]\npath="lib.rs"\n');
  writeFileSync(file,rs);
  const index=moduleIndex(root,out,hostCfg(arch,"linux")),dest=index.target(file);
  const resolve=index.resolver(file,dest,()=>undefined,true);
  return {ts:bodyModule(rustTokens(rs,true),resolve.recordIndex!(),resolve),dest,index,file,out};
}

test("standard failures, lazy assertion fields and ordered output work together",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-assertions-"));
  try{
    await Bun.write(join(dir,"root/lib.rs"),"");
    for(const arch of ["arm64","x64"]){
      const {ts,dest,index,file,out}=fixture(dir,source,arch);
      expect(ts).toContain("return unreachable(");
      expect(ts).toContain('assert_ne(y, 5)');
      expect(ts).toContain('panic(format_str("missing {label}", label))');
      await Bun.write(dest,ts);
      await index.writePaths(new Map([[file,ts]]));
      const entry=join(out,"main.ts"),config=join(out,"tsconfig.json");
      await Bun.write(entry,`
import {failure,demand,ensure_valid,render,check,order} from "./lib";
for(let n=0;n<6;n++)try{console.log(failure(n,"測試🦀"));}catch(e){console.log(String(e))}
try{demand(null,"輸入");}catch(e){console.log(String(e))}
try{ensure_valid(-1);}catch(e){console.log(String(e))}
console.log(demand(32,"語言"));
ensure_valid(4);
check(32);
render(14,"測試🦀");
order();
`);
      const audit=auditProbe(dir,dest,config);
      expect(audit.causes,audit.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,entry,config);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stderr.toString()).toBe('14 "測試🦀"\n');
        expect(run.stdout.toString()).toBe(`Error: explicit panic
Error: bad 測試🦀: { 1 }
Error: internal error: entered unreachable code: value 2
Error: not yet implemented: add 3
Error: not implemented
5
Error: missing 輸入
Error: nonpositive: -1
32
{測試🦀 0e 1 1}
12 2/1/2
33
`);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);
test("unchecked macro inputs, shadowing and false divergence are rejected",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-bad-assertions-"));
  try{
    await Bun.write(join(dir,"root/lib.rs"),"");
    for(const bad of [
      'macro_rules! panic {()=>{42}} fn f()->i32 { panic!(); }',
      'fn f()->i32{ println!("cannot produce a value"); }',
      'fn f(x:bool){assert_eq!(x,1,"wrong type");}',
      'fn f(){panic!("{}");}',
      'fn f(){unreachable!("{word}",other=2);}',
      'fn f(){eprintln!("{x}",x=1,x=2);}',
      'fn f(){eprint!("{x}",x=1,2);}',
      'fn f(){assert_ne!(1i32,2u32);}',
      'fn f(){assert_matches!(true,Some(_));}',
      'fn f(x:&str){println!(x);}',
      'fn f(){stdx::unreachable!();}',
      'fn f(){print!();}',
    ])expect(()=>fixture(dir,bad),bad).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

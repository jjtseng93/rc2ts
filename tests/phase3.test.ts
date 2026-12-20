import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {CompilerInput,Session} from "../src/interface";
import {parse} from "../output/rustc_interface/src/passes.partial";
import {buildMir,CompilerQueries,emitLLVM} from "../src/rustc";
import {translate} from "../src/translate";
import {emitMir} from "../src/rustc-output";

async function compile(source:string){
  const session=new Session({input:CompilerInput.Str("flow.rs",source)});
  return new CompilerQueries(session,await parse(session)).codegen();
}
const clang=Bun.which("clang")??Bun.which("clang-19");
const native=test.skipIf(!clang);
async function execute(source:string,expected:string){
  const ir=await compile(source);
  const cwd=mkdtempSync(join(tmpdir(),"rc2ts-flow-"));
  try{
    const ts=join(cwd,"flow.ts");
    await Bun.write(ts,translate(source));
    const js=Bun.spawnSync([process.execPath,ts],{cwd,timeout:3000});
    expect(js.exitCode).toBe(0);
    expect(js.stdout.toString()).toBe(expected);
    for(const level of ["-O0","-O2"]){
      const build=Bun.spawnSync([clang!,"-x","ir","-",level,"-Wno-override-module","-o","prog"],{cwd,stdin:Buffer.from(ir)});
      if(build.exitCode)throw Error(build.stderr.toString());
      const run=Bun.spawnSync([join(cwd,"prog")],{cwd,timeout:3000});
      expect(run.exitCode).toBe(0);
      expect(run.stdout.toString()).toBe(expected);
    }
  }finally{rmSync(cwd,{recursive:true,force:true});}
}
const sample="tests/fixtures/control_flow.rs";
test("MIR has distinct function bodies and LLVM has recursive scalar calls",async()=>{
  const body=await buildMir(sample);
  const mir=emitMir(body);
  expect(mir).toContain("fn fib(_1: u32) -> u32");
  expect(mir).toContain("fn gcd(_1: u32, _2: u32) -> u32");
  expect(mir).toContain("switchInt(");
  expect(mir).not.toContain("$while");
  const ir=emitLLVM(body);
  expect(ir).toContain('define internal i32 @"crate::gcd"(i32 %arg0, i32 %arg1)');
  expect(ir.match(/call i32 @"crate::fib"/g)).toHaveLength(3);
});

native("recursive Fibonacci and Euclidean GCD",async()=>{
  await execute(await Bun.file(sample).text(),"fib(20) = 6765\ngcd(1071, 462) = 21\n");
});

native("nested loop targets, forward calls, bool returns, branch initialization and Unicode",async()=>{
  await execute(`
    fn main(){
      let mut total=0;
      while total<6 {
        let mut i=0;
        let v=loop { i+=1; if i<3 { continue; } break i; };
        total+=v;
      }
      let answer:i32;
      if even(total) {answer=加倍(total);} else {answer=0;}
      if answer>0 {println!("👩🏽‍💻 {}",answer);}
    }
    fn even(n:i32)->bool { if n==0 { true } else { odd(n-1) } }
    fn odd(n:i32)->bool { if n==0 { false } else { even(n-1) } }
    fn 加倍(n:i32)->i32 { return n*2; }
  `,"👩🏽‍💻 12\n");
});

native("match evaluates its scrutinee once and only executes the chosen arm",async()=>{
  await execute(`
    fn probe(x:i32)->i32 {println!("probe");x}
    fn classify(n:i32)->i32 {
      match probe(n) { -1 => 9, 0 | 1 => 4, _ => { n + 1 } }
    }
    fn flag(b:bool)->i32 { match b { true=>7, false=>8 } }
    fn main(){
      println!("{} {} {} {}",classify(-1),classify(1),classify(7),flag(false));
    }
  `,"probe\nprobe\nprobe\n9 4 8 8\n");
});

test("reject invalid signatures, calls, conditions, exits and missing arms before LLVM",async()=>{
  for(const [source,code] of [
    ["fn main(x:u8){}","E0580"],
    ["fn f(x:i32,x:i32){}fn main(){}","E0415"],
    ["fn f(){}fn f(){}fn main(){}","E0428"],
    ["fn f(x:i32){}fn main(){f();}","E0061"],
    ["fn f()->u32{return true;}fn main(){}","E0308"],
    ["fn main(){if 2 {}}","E0308"],
    ["fn main(){let a:i32;if true {a=1;}println!(\"{a}\");}","E0381"],
    ["fn main(){break;}","E0268"],
    ["fn main(){continue;}","E0268"],
    ["fn main(){while true {break 1;}}","E0571"],
    ["fn main(){match 2 {1=>1};}","E0004"],
  ])await expect(compile(source)).rejects.toThrow(code);
});

test("scalar TS blocks validate conditions, loop exits and initialized bindings",()=>{
  for(const body of [
    "while 1 {}", "if 1 {}", "break;", "continue;", "while true {break 2;}",
    "let a:i32; if true {a=1;} println!(\"{a}\");",
    "let a:i32; if true {a=1;} a=2;",
    "let a:i32; while false {a=1;} println!(\"{a}\");",
    "if true {let x=1;} println!(\"{x}\");",
  ])expect(()=>translate("fn main(){"+body+"}")).toThrow();
});

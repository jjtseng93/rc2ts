import {test,expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {CompilerInput,Session} from "../src/interface";
import {parse} from "../output/rustc_interface/src/passes.partial";
import {CompilerQueries,compileRust} from "../src/rustc";

const clang=Bun.which("clang")??Bun.which("clang-19");
const native=test.skipIf(!clang);
async function compile(body:string){
  const session=new Session({input:CompilerInput.Str("ops.rs","fn main(){"+body+"}")});
  return new CompilerQueries(session,await parse(session)).codegen();
}
function execute(ir:string,level=0){
  if(!clang)throw Error("clang unavailable");
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-scalar-"));
  try{
    const file=join(dir,"program");
    const build=Bun.spawnSync({cmd:[clang,"-x","ir","-","-Wno-override-module","-O"+level,"-o",file],stdin:Buffer.from(ir)});
    if(build.exitCode!==0)throw Error(build.stderr.toString());
    const run=Bun.spawnSync([file]);
    return {status:run.exitCode,stdout:run.stdout.toString(),stderr:run.stderr.toString()};
  }finally{rmSync(dir,{recursive:true,force:true});}
}

test("Phase 2 comes from MIR loads and checked add, with type errors before LLVM",async()=>{
  const ir=await compileRust("examples/arithmetic.rs");
  expect(ir).toContain("store i32 10");
  expect(ir).toContain("store i32 20");
  expect(ir).toMatch(/call \{ i32, i1 \} @llvm.sadd.with.overflow.i32\(i32 %v\d+, i32 %v\d+\)/);
  expect(ir).toContain("call %slice @fmt.digits.i32.10");
  await expect(compile('let a=10;let b=false;println!("{}",a+b);')).rejects.toThrow("E0277");
  await expect(compile('let x: bool=1;')).rejects.toThrow("E0308");
  await expect(compile('let x=4; x=7;')).rejects.toThrow("E0384");
  await expect(compile('let x:i16;println!("{x}");')).rejects.toThrow("E0381");
  await expect(compile('println!("{:x}",true);')).rejects.toThrow("E0277");
});

native("Phase 2 acceptance binary prints the computed sum",async()=>{
  const ir=await compileRust("examples/arithmetic.rs");
  for(const level of [0,2])expect(execute(ir,level)).toEqual({status:0,stdout:"30\n",stderr:""});
});

native("all integer widths retain signed minima and unsigned maxima",async()=>{
  let body="",out="";
  for(const ty of ["i8","i16","i32","i64","i128","isize","u8","u16","u32","u64","u128","usize"]){
    const width=BigInt(ty.endsWith("size")?64:ty.slice(1));
    const value=ty[0]==="i"?-(1n<<(width-1n)):(1n<<width)-1n;
    body+=`let v=${value}${ty};println!("{v} {v:b} {v:X}");`;
    const bits=BigInt.asUintN(Number(width),value);
    out+=`${value} ${bits.toString(2)} ${bits.toString(16).toUpperCase()}\n`;
  }
  expect(execute(await compile(body))).toEqual({status:0,stdout:out,stderr:""});
});

native("captures, repeated positions, UTF-8 fill, NUL, and stderr",async()=>{
  const literal="\uFEFF中文🚀".repeat(26);
  const ir=await compile(`
    let n=23;
    println!("${literal}{{{n}}} {n:#08x} {n:#b} {n:+05} {n:🚀^7}");
    print!("\\0{1}:{0}:{1}", 8 * 3, !false);
    let x="測試✨";
    eprintln!("{x} {}", -9);
  `);
  expect(execute(ir)).toEqual({status:0,stdout:literal+"{23} 0x000017 0b10111 +0023 🚀🚀23🚀🚀🚀\n\0true:24:true",stderr:"測試✨ -9\n"});
});

native("compound assignment, signed shifts and short circuit evaluation",async()=>{
  const result=execute(await compile(`
    let mut x=5i16; x += x; let y=x<<2u8; let zero=0;
    let a=false && x/zero>0; let b=true || x/zero<2;
    println!("{} {} {} {} {}",y,a,b,-6i32>>1i8,255u8>>1u128);
  `));
  expect(result).toEqual({status:0,stdout:"40 false true -3 127\n",stderr:""});
});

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
  const ir=await compileRust("tests/fixtures/arithmetic.rs");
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
  const ir=await compileRust("tests/fixtures/arithmetic.rs");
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

native("signed i128 checked multiplication links without compiler-rt and reports overflow",async()=>{
  const min=-(1n<<127n);
  const ir=await compile(`
    let a=-18446744073709551616i128;
    let b=9223372036854775808i128;
    println!("{} {} {}",a*b,a*(b-1),(-a)*(b-1));
    let mut x=${min}i128;
    x *= -1;
    println!("{x}");
  `);
  for(const level of [0,2]){
    const result=execute(ir,level);
    expect(result.status).toBe(101);
    expect(result.stdout).toBe(`${min} ${min+(1n<<64n)} ${-min-(1n<<64n)}\n`);
    expect(result.stderr).toContain("attempt to multiply with overflow");
  }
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

native("Rust text width and precision count Unicode scalars in string and boolean values",async()=>{
  const ir=await compile(`
    let s="中👩🏽‍💻e\\u{301}🇹🇼\\0!";
    let mut t="a";
    println!("|{s:.2}|{s:.5}|{s:🌟^10.7}|{s:💠>13}|{s:4.0}|{t:2}|");
    t="我🦀到";
    let empty="";
    println!("|{t:>5.2}|{t:>2.5}|{t:0>6}|{t:05}|{empty:3.2}|");
    let a=true;
    let b=false;
    println!("|{a:.2}|{b:.3}|{a:.1?}|{b:9.4?}|{b:🚀^8.2}|{b:08}|{a:2.0}|");
  `);
  const stdout="|中👩|中👩🏽‍💻|🌟中👩🏽‍💻e\u0301🌟🌟|💠💠中👩🏽‍💻e\u0301🇹🇼\0!|    |a |\n"+
    "|   我🦀|我🦀到|000我🦀到|我🦀到  |   |\n"+
    "|tr|fal|t|fals     |🚀🚀🚀fa🚀🚀🚀|false   |  |\n";
  for(const level of [0,2])expect(execute(ir,level)).toEqual({status:0,stdout,stderr:""});
});

native("hex debug only changes the radix for integers",async()=>{
  const ir=await compile('println!("{:x?} {:X?} {:x?} {:X?} {:x?}",-145,-145,1.0,1.0f32,false);');
  expect(execute(ir).stdout).toBe("ffffff6f FFFFFF6F 1.0 1.0 false\n");
});

native("compound assignment, signed shifts and short circuit evaluation",async()=>{
  const result=execute(await compile(`
    let mut x=5i16; x += x; let y=x<<2u8; let zero=0;
    let a=false && x/zero>0; let b=true || x/zero<2;
    println!("{} {} {} {} {}",y,a,b,-6i32>>1i8,255u8>>1u128);
  `));
  expect(result).toEqual({status:0,stdout:"40 false true -3 127\n",stderr:""});
});

native("float display uses the source precision, shortest ties, and fixed rounding",async()=>{
  const ir=await compile(`
    let a=0.1f32+0.2;
    let b=0.1+0.2;
    println!("{} {} {:?} {:.2} {:E}",a,b,a,b,b);
    println!("{} {} {} {:+05.1} {:.0e}",123456789012345.125f64,1234567.25f32,150000.125f32,1.25,-0.001);
    let t=0.00001;
    println!("{} {:?} {t:E} {t:.5E} {t:☆^15.4}",t,t);
    println!("{:?} {} {} {:e}",1.0f32,1e24,1e-100,5e-324);
  `);
  const stdout="0.3 0.30000000000000004 0.3 0.30 3.0000000000000004E-1\n"+
    "123456789012345.13 1234567.3 150000.13 +01.2 -1e-3\n"+
    "0.00001 1e-5 1E-5 1.00000E-5 ☆☆☆☆0.0000☆☆☆☆☆\n"+
    "1.0 1"+"0".repeat(24)+" 0."+"0".repeat(99)+"1 5e-324\n";
  for(const level of [0,2])expect(execute(ir,level)).toEqual({status:0,stdout,stderr:""});
});

native("float comparison, signed zero, division by zero, infinity and NaN",async()=>{
  const ir=await compile(`
    let z=0.0f64;
    let inf=1.0/z;
    let nan=z/z;
    println!("{} {} {} {:+} {:+} {:?}",z,-z,inf,-inf,nan,-z);
    println!("{} {} {} {} {} {}",nan!=nan,nan==nan,nan<1.0,nan<=inf,nan>z,nan>=z);
  `);
  expect(execute(ir)).toEqual({status:0,stdout:"0 -0 inf -inf NaN -0.0\ntrue false false false false false\n",stderr:""});
});

native("root CLI links the math library for LLVM frem",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-frem-"));
  try{
    const file=join(dir,"modulus");
    const src='fn main(){let x=5.5;let y=x%2.0;println!("{} {}",y,-5.5f32%2.0);}';
    const result=Bun.spawnSync({cmd:[process.execPath,join(import.meta.dir,"../rustc.ts"),"-","-o",file],stdin:Buffer.from(src)});
    if(result.exitCode!==0)throw Error(result.stderr.toString());
    const run=Bun.spawnSync([file]);
    expect(run.stdout.toString()).toBe("1.5 -1.5\n");
    expect(run.exitCode).toBe(0);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

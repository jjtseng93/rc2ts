import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {i32,f32,f64} from "../src/compat";
import {translate} from "../src/translate";
import {rustTokens} from "../src/rust";
import {translateTree} from "../src/main";
import {similarity} from "../src/similarity";
import {buildProbe} from "./native-audit";

test("integer powers accept u32 exponents and keep exact JS integers",()=>{
  expect((2).pow(3)).toBe(8);
  expect((-2).pow(3)).toBe(-8);
  expect((-2).pow(4)).toBe(16);
  expect((0).pow(0)).toBe(1);
  expect((-0).pow(3)).toBe(0);
  expect((-1).pow(0xffff_ffff)).toBe(-1);
  expect((2).pow(52)).toBe(2**52);
  expect(()=>(2).pow(53)).toThrow(RangeError);
  for (const n of [NaN,Infinity,2.5,Number.MAX_SAFE_INTEGER+1])
    expect(()=>n.pow(2)).toThrow(RangeError);
  for (const n of [-1,NaN,1.5,Infinity,0x1_0000_0000])
    expect(()=>(2).pow(n)).toThrow(RangeError);
});

test("float powers distinguish signed integer exponents from floating exponents",()=>{
  expect((2).powi(-2)).toBe(0.25);
  expect((-0).powi(-3)).toBe(-Infinity);
  expect((-0).powi(3)).toBe(-0);
  expect((-1).powi(-0x8000_0000)).toBe(1);
  expect((-1).powi(0x7fff_ffff)).toBe(-1);
  expect(NaN.powi(0)).toBe(1);
  for (const n of [NaN,1.5,Infinity,-0x8000_0001,0x8000_0000])
    expect(()=>(2).powi(n)).toThrow(RangeError);
  expect((9).powf(0.5)).toBe(3);
  expect((-1).powf(0.5)).toBeNaN();
  expect((1).powf(NaN)).toBe(1);
  expect(NaN.powf(0)).toBe(1);
  expect((-1).powf(Infinity)).toBe(1);
  expect((-1).powf(-Infinity)).toBe(1);
});

const compat=resolve(import.meta.dir,"../src/compat.ts");

test("typed receivers apply width checks and single precision",()=>{
  expect(i32(-2).pow(31)).toBe(-2147483648);
  expect(()=>i32(2).pow(31)).toThrow(RangeError);
  expect(()=>i32(0x8000_0000).pow(0)).toThrow(RangeError);
  expect(f32(2.3).powi(2)).toBe(Math.fround(Math.fround(2.3)**2));
  expect(f64(2).powi(-2)).toBe(0.25);
  expect(f64(1).powf(NaN)).toBe(1);
  expect(f32(-1).powf(-Infinity)).toBe(1);
});

test("decimal tokens distinguish suffixes and exponents from method calls, ranges and tuple fields",()=>{
  expect(rustTokens("2_i32.pow(3) 1..2.0 a.0.1 1.5e-3_f32 0xff32 1_f64 2usize")).toEqual([
    "2_i32",".","pow","(","3",")","1","..","2.0","a",".","0",".","1","1.5e-3_f32","0xff32","1_f64","2usize",
  ]);
  expect(rustTokens("1 /* 🦀 */ . 5 f64")).toEqual(["1",".","5","f64"]);
  expect(rustTokens("pair.0 /* nested /* */ */ .1")).toEqual(["pair",".","0",".","1"]);
});

const powers=`fn main() {
    let integer_base: i32 = 2;
    let cube = integer_base.pow(3);
    let floating_base: f64 = 2.0;
    let reciprocal = floating_base.powi(-2);
    let radicand: f64 = 9.0;
    let root = radicand.powf(0.5);
    println!("{} {} {}", cube, reciprocal, root);
}`;

test("single-file and batch power expressions pass similarity and AOT without a crate manifest",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-methods-"));
  try{
    const source=join(dir,"input"),output=join(dir,"output");
    await Bun.write(join(source,"renamed.rs"),powers);
    const other=`fn main() {
    let original_quantity = 5;
    let final_quantity = increase_quantity(original_quantity);
    println!("剩餘數量 🧮 {}", final_quantity);
}
fn increase_quantity(original_quantity: i32) -> i32 {
    original_quantity + 37
}`;
    await Bun.write(join(source,"other.rs"),other);
    const standalone=join(dir,"single.ts");
    await Bun.write(standalone,translate(powers,standalone));
    expect(await translateTree(source,output)).toEqual({written:2,errors:[]});
    const tree=join(output,"renamed.ts"),config=join(output,"tsconfig.json");
    const program=await Bun.file(tree).text();
    expect(program).toContain("i32(integer_base).pow(3)");
    expect(program).toContain("f64(floating_base).powi(-2)");
    expect(program).toContain("f64(radicand).powf(0.5)");
    expect(await Bun.file(standalone).text()).not.toContain("import ");
    for(const file of [standalone,tree,join(output,"other.ts")]){
      const expected=file.endsWith("other.ts")?"剩餘數量 🧮 42\n":"8 0.25 3\n";
      const code=await Bun.file(file).text();
      expect(similarity(file.endsWith("other.ts")?other:powers,code)).toBeGreaterThanOrEqual(0.6);
      const {causes,probe}=buildProbe(dir,file,file===standalone?null:config);
      expect(causes).toBe(0);
      for(const cmd of [[process.execPath,file],[probe]]){
        const child=Bun.spawnSync(cmd,{cwd:dir});
        expect(child.exitCode).toBe(0);
        expect(child.stdout.toString()).toBe(expected);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},30000);

function run(source:string){
  const js=new Bun.Transpiler({loader:"ts"}).transformSync(translate(source));
  const child=Bun.spawnSync([process.execPath,"-e",js]);
  if(child.exitCode)throw Error(child.stderr.toString());
  return child.stdout.toString();
}

test("postfix calls bind before negation and preserve Rust exponent types",()=>{
  expect(run(`fn main(){
    let 基數:i32=2;
    println!("{} {} {} {}", (-2_i32).pow(2), -2_i32.pow(2), 基數.pow(2).pow(3), 2usize.pow(24));
    println!("{} {} {}", 2.0_f64 /* 🥭 */ . powi(-2,), 9.0f32.powf(0.5), 3u8.pow(4));
  }`)).toBe("4 -4 64 16777216\n0.25 3 81\n");
  for(const expr of ["2.pow(3)","2.0.powi(2)","2i32.pow(-1)","2u8.pow(8)","2i32.pow(31)",
      "2i32.pow(3i32)","2i32.pow(3.0)","1.0f32.powf(2.0f64)","1.0f64.powi(1u32)",
      "2.0f64.pow(3)","2i32.powf(3.0)","2i32.pow(3,4)","false.pow(3)","2i32.unknown(3)"]){
    expect(()=>translate("fn main(){let x="+expr+";}")).toThrow(SyntaxError);
  }
});

test("f32 rounds each intermediate and floating Display handles zero, large and tiny values",()=>{
  expect(()=>translate("fn main(){let n:f32=-1e100;}")).toThrow("浮點常值超出範圍");
  expect(()=>translate("fn main(){let n=1e100f32;}")).toThrow("浮點常值超出範圍");
  expect(run(`fn main(){
    let left: f64=7.5;
    let right: f64=2.0;
    println!("{} {} {} {} {}",left+right,left-right,left*right,left/right,left%right);
    let n:f32=16_777_216.0+1.0-16_777_216.0;
    let mut v:f32=2.3;
    v*=2.0;
    println!("{n} {v} {} {} {}",2.3f32.powi(2),2.3f32.powf(2.0),-0.0f64);
    println!("{} {} {} {} {}",1.0e-8,1.5e23,1.0/0.0,-1.0/0.0,0.0/0.0);
  }`)).toBe("9.5 5.5 15 3.75 1.5\n0 4.6 5.29 5.29 -0\n0.00000001 150000000000000000000000 inf -inf NaN\n");
});

test("f32 decimals avoid double rounding at midpoints and at both limits",()=>{
  expect(run(`fn main(){
    let n:f32=1.000000059604644775390625;
    let m:f32=1.00000005960464477539062500001;
    let r:f32=-1.0000001788139343261718749999999;
    let s=7.0064923216240853547e-46f32;
    let t=3.4028235677973366163e38f32;
    println!("{} {} {} {} {}",n,m,r,s,t);
  }`)).toBe("1 1.0000001 -1.0000001 0.000000000000000000000000000000000000000000001 "+
    "340282350000000000000000000000000000000\n");
});

test("non-constant powers check the result and evaluate each operand once",()=>{
  const defs=`fn base(x:i32)->i32{ println!("base"); x }
    fn exponent(n:u32)->u32{ println!("exp"); n }
    fn root(x:f64,e:f64)->f64{x.powf(e)}`;
  expect(run(defs+`fn main(){
    println!("{0} {0}",base(3).pow(exponent(4)));
    println!("{} {}",root(1.0,0.0/0.0),root(-1.0,1.0/0.0));
  }`)).toBe("base\nexp\n81 81\n1 1\n");
  expect(()=>run(defs+'fn main(){println!("{}",base(2).pow(31));}')).toThrow("RangeError");
});

test("numeric methods are non-enumerable and coexist with host prototypes",()=>{
  for (const key of ["pow","powi","powf"]){
    const desc=Object.getOwnPropertyDescriptor(Number.prototype,key)!;
    expect(desc.enumerable).toBeFalse();
    expect(desc.writable && desc.configurable).toBeTrue();
    expect(()=>desc.value.call("2",3)).toThrow(TypeError);
  }
  // Isolate these two host configurations from the test runner's realm.
  for (const [before,after] of [
    ['Object.defineProperty(Number.prototype,"pow",{value:()=>42});','(2).pow(3)===42 && (2).powi(-2)===0.25'],
    ['Object.freeze(Number.prototype);','!Reflect.has(Number.prototype,"pow")'],
  ]){
    const code=before+'await import('+JSON.stringify(compat)+'); if(!('+after+')) throw Error("prototype changed");';
    const child=Bun.spawnSync([process.execPath,"-e",code]);
    if(child.exitCode!==0)throw Error(child.stderr.toString());
  }
});

test("compat installs the extensions without AOT causes and direct calls run in a compiled executable",async()=>{
  const cwd=mkdtempSync(join(tmpdir(),"rc2ts-powers-"));
  try {
    expect(buildProbe(cwd,compat,null).causes).toBe(0);
    const file=join(cwd,"probe.ts");
    await Bun.write(file,'import '+JSON.stringify(compat)+';\n'+
      'console.log("%s %s %s", (2).pow(3), (2).powi(-2), (9).powf(0.5));');
    // Bun can still report dynamic lookup at each prototype call. This
    // probe checks runtime compatibility independently of the output gate.
    const {probe}=buildProbe(cwd,file,null);
    const run=Bun.spawnSync([probe]);
    expect(run.exitCode).toBe(0);
    expect(run.stdout.toString()).toBe("8 0.25 3\n");
  } finally {rmSync(cwd,{recursive:true,force:true});}
},30000);

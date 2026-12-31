import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {translate} from "../src/translate";
import {fileSimilarity} from "../src/similarity-review";
import {checkScore,SimilarityError} from "../src/similarity";
import {expect_panic} from "../src/compat";
import {auditProbe,buildProbe} from "./native-audit";

const source=`fn twice(value: i32) -> i32 {
    value + value
}
#[test]
fn verifies_equal_products_with_positive_numbers() {
    println!("開始 🦀");
    assert_eq!(twice(11),22);
    assert_eq!(twice(13),26);
    assert_eq!(twice(14),28);
}
#[test]
#[should_panic(expected = r#"錯誤🦀"#)]
fn rejects_invalid_messages() {
    panic!("舊的錯誤🦀已處理");
}
#[test]
#[should_panic]
fn detects_failed_assertion() {
    assert_eq!(twice(5),8);
}
#[test]
#[ignore = "manual execution only"]
fn manual_check() {
    println!("manual");
}
#[test]
fn verifies_subsequent_checks() -> () {
    assert!(twice(42) == 84);
    assert!(twice(43) == 86);
    println!("結束 🍊");
}`;

async function setup(dir:string,arch:string,s=source){
  const base=join(dir,"sample"),out=join(dir,arch),file=join(base,"tests/operations.rs");
  await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\nversion="0.1.0"');
  await Bun.write(join(base,"src/lib.rs"),"");
  await Bun.write(file,s);
  const idx=moduleIndex(base,out,hostCfg(arch,"linux"),new Map(),undefined,[],new Map(),new Map(),new Map(),{tests:true});
  const target=idx.target(file),r=idx.resolver(file,target,()=>undefined,true);
  expect(r.cfg?.has("test")).toBe(true);
  const emit=(text:string,opts={})=>bodyModule(rustTokens(text,"docs"),r.recordIndex!(),Object.assign({},r,opts));
  return {file,r,out,idx,target,emit};
}

test("test units run only at entry, ignore explicit tests and match Rust panic payloads",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-test-unit-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {file,r,out,idx,target,emit}=await setup(dir,arch);
      const code=emit(source);
      expect(translate(source,target,r)).toBe(code);
      expect(code).toContain("if (import.meta.main)");
      expect(code).toContain("export function manual_check()");
      // A short body with long test names currently pays for the second
      // reference at the entry point. Test that this draft remains blocked.
      expect(()=>checkScore(file,fileSimilarity(file,source,code).rawScore)).toThrow(SimilarityError);
      await Bun.write(target,code);
      await idx.writePaths(new Map([[file,code]]));
      const entry=join(out,"run.ts"),cfg=join(out,"tsconfig.json");
      await Bun.write(entry,'import {manual_check} from "./tests/operations";\nmanual_check();');
      for(const [main,stdout] of [[target,"開始 🦀\n結束 🍊\n"],[entry,"manual\n"]]){
        const {probe,causes,log}=buildProbe(dir,main,cfg);
        expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,main],[probe]]){
          const run=Bun.spawnSync(cmd,{cwd:out});
          expect(run.exitCode,run.stderr.toString()).toBe(0);
          expect(run.stdout.toString()).toBe(stdout);
        }
      }
      for(const bad of [source.replace("舊的錯誤","其他"),source.replace("twice(5),8","twice(4),8")]){
        await Bun.write(target,emit(bad));
        expect(auditProbe(dir,target,cfg).causes).toBe(0);
        const run=Bun.spawnSync([process.execPath,target],{cwd:out});
        expect(run.exitCode).not.toBe(0);
        expect(run.stderr.toString()).toContain(bad.includes("其他")?"其他🦀":"did not panic");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("invalid test directives and host errors cannot turn a failed test into a pass",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-test-invalid-"));
  try{
    const {emit}=await setup(dir,"arm64");
    expect(()=>emit(source,{cfg:new Set()})).toThrow(SyntaxError);
    expect(()=>emit(source,{binaryRoot:true})).toThrow(SyntaxError);
    for(const bad of [
      "#[test] fn test_it(i:i32){}",
      "#[test] fn test_it<T>(){}",
      "#[test] fn test_it()->i32{4}",
      "#[test] const fn test_it(){}",
      "#[test] #[test] fn test_it(){}",
      "#[ignore] fn other(){}",
      "#[test] #[ignore=10] fn test_it(){}",
      "#[test] #[should_panic(value=5)] fn test_it(){}",
      "#[test] #[should_panic(expected=1)] fn test_it(){}",
      "pub struct Test {pub n:i32} impl Test{#[test] fn test_it(){}}",
      "pub fn outer(){ #[test] fn inner(){} inner(); }",
    ])expect(()=>emit(bad),bad).toThrow(SyntaxError);
    for(const err of [Error("host"),TypeError("host"),RangeError("host")]){
      expect(()=>expect_panic(err,"host")).toThrow("host");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
});

const euclid=`fn gcd(mut a: u32, mut b: u32) -> u32 {
    while b != 0 {
        let remainder = a % b;
        a = b;
        b = remainder;
    }
    a
}

#[test]
fn common_factors() {
    assert_eq!(gcd(12, 15), 3);
    assert_eq!(gcd(270, 192), 6);
    assert_eq!(gcd(28657, 46368), 1);
}
#[test]
fn symmetry() {
    let mut n = 1;
    while n < 100 {
        assert_eq!(gcd(60, n), gcd(n, 60));
        assert_eq!(gcd(n, 0), n);
        assert_eq!(gcd(n, n), n);
        n += 1;
    }
}`;
test("a test crate with ordinary helpers and loops clears both publication gates",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-euclid-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {file,r,out,idx,target,emit}=await setup(dir,arch,euclid);
      const code=emit(euclid);
      expect(translate(euclid,target,r)).toBe(code);
      expect(fileSimilarity(file,euclid,code).rawScore).toBeGreaterThanOrEqual(.6);
      await Bun.write(target,code);
      await idx.writePaths(new Map([[file,code]]));
      const {probe,causes,log}=buildProbe(dir,target,join(out,"tsconfig.json"));
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,target],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

const integers=`pub fn quotient(a:i32,b:i32)->i32 { a / b }
pub fn remainder(a:i32,b:i32)->i32 { a % b }
pub fn tiny(mut a:i8,b:i8)->i8 { a %= b; a }
pub fn unsigned(mut a:u32,b:u32)->u32 { a /= b; a }
pub fn wide(a:i64,b:i64)->i64 { a / b }
pub fn widest(a:i128,b:i128)->i128 { a % b }
pub fn unsigned_wide(a:u128,b:u128)->u128 { a / b }
pub fn use_byte(n:u8)->u8 { n }
pub fn steps()->u8 {
    let mut n = 0;
    while 100 > n {
        n = use_byte(n) + 1;
    }
    n
}`;
const exercise=`import {quotient,remainder,unsigned,wide,tiny,widest,unsigned_wide,steps} from "./tests/operations";
import {expect_panic} from "@rc2ts/compat";
console.log(quotient(-7,3),remainder(-7,3),tiny(-9,7),unsigned(0xffffffff,3),steps());
console.log(Object.is(quotient(1,-2),-0),Object.is(remainder(-4,2),-0));
console.log(wide(-7n,3n).toString(),widest(-7n,3n).toString(),unsigned_wide(2n**126n,2n**120n).toString());
try { quotient(2,0); expect_panic(); } catch(e) { expect_panic(e,"divide by zero"); }
try { remainder(2,0); expect_panic(); } catch(e) { expect_panic(e,"divisor of zero"); }
try { unsigned_wide(2n,0n); expect_panic(); } catch(e) { expect_panic(e,"divide by zero"); }
try { widest(2n,0n); expect_panic(); } catch(e) { expect_panic(e,"divisor of zero"); }
try { tiny(-128,-1); expect_panic(); } catch(e) { expect_panic(e,"remainder with overflow"); }
try { quotient(-2147483648,-1); expect_panic(); } catch(e) { expect_panic(e,"divide with overflow"); }
try { wide(-(2n**63n),-1n); expect_panic(); } catch(e) { expect_panic(e,"divide with overflow"); }
try { widest(-(2n**127n),-1n); expect_panic(); } catch(e) { expect_panic(e,"remainder with overflow"); }`;

test("integer division truncates and MIN overflow and zero are Rust panics for number and bigint",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-int-div-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {file,out,idx,target,emit}=await setup(dir,arch,integers);
      const code=emit(integers);
      // Isolated operator probes exercise the runtime, not the set of
      // published compiler files. Check the short draft is still gated.
      expect(()=>checkScore(file,fileSimilarity(file,integers,code).rawScore)).toThrow(SimilarityError);
      await Bun.write(target,code);
      await idx.writePaths(new Map([[file,code]]));
      const entry=join(out,"run.ts"),cfg=join(out,"tsconfig.json");
      await Bun.write(entry,exercise);
      expect(auditProbe(dir,target,cfg).causes).toBe(0);
      const {probe,causes,log}=buildProbe(dir,entry,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("-2 -1 -2 1431655765 100\nfalse false\n-2 -1 64\n");
      }
      for(const bad of [
        integers.replace("100 > n","256 > n"),
        integers.replace("let mut n = 0","let mut n = 256"),
        integers.replace("a / b","a / 0"),
        integers.replace("a % b","a % 0x0"),
        integers.replace("a:i32,b:i32","a:i32,b:u16"),
      ])expect(()=>emit(bad),bad).toThrow(SyntaxError);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

const shifts=`pub fn byte(x:u8,n:i16)->u8 {x<<n}
pub fn signed_short(x:i16,n:u32)->i16 {x<<n}
pub fn left(x:u32,n:usize)->u32 {x<<n}
pub fn right(x:u32,n:i64)->u32 {x>>n}
pub fn signed_right(x:i32,n:u32)->i32 {x>>n}
pub fn offset(x:u64,n:u32)->u64 {x<<n}
pub fn extract(x:u64,n:u32)->u32 {(x>>n) as u32}
pub fn adjust(mut x:i64,n:u32)->i64 {x>>=n;x}
pub fn highest(x:i128,n:u64)->i128 {x<<n}
pub fn drop_bits(x:u128,n:i32)->u128 {x>>n}
`;
test("mixed widths check shift counts and retain the signedness and width of the left operand",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-shifts-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {file,out,idx,target,emit}=await setup(dir,arch,shifts);
      const code=emit(shifts);
      await Bun.write(target,code);
      await idx.writePaths(new Map([[file,code]]));
      const entry=join(out,"run.ts"),cfg=join(out,"tsconfig.json");
      await Bun.write(entry,`import {byte,signed_short,left,right,signed_right,offset,extract,adjust,highest,drop_bits} from "./tests/operations";
import {expect_panic} from "@rc2ts/compat";
console.log(byte(255,1),signed_short(257,8),left(1,31),right(0xffffffff,31n),signed_right(-123,31));
console.log(offset(3n,63).toString(),extract(0xabcdef0123456789n,32),adjust(-123n,1).toString());
console.log(highest(1n,127n).toString(),drop_bits(0xffffn<<112n,120).toString());
try { byte(1,-1); expect_panic(); } catch(e) { expect_panic(e,"shift left with overflow"); }
try { byte(1,8); expect_panic(); } catch(e) { expect_panic(e,"shift left with overflow"); }
try { right(4,-1n); expect_panic(); } catch(e) { expect_panic(e,"shift right with overflow"); }
try { highest(2n,1n<<63n); expect_panic(); } catch(e) { expect_panic(e,"shift left with overflow"); }
try { adjust(3n,64); expect_panic(); } catch(e) { expect_panic(e,"shift right with overflow"); }`);
      const typed=Bun.spawnSync([process.execPath,"check","--no-script","--strict","--no-follow-imports",target,entry],{cwd:out});
      expect(typed.exitCode,typed.stdout.toString()+typed.stderr.toString()).toBe(0);
      const a=auditProbe(dir,target,cfg),b=buildProbe(dir,entry,cfg);
      expect(a.causes,a.log).toBe(0);
      expect(b.causes,b.log).toBe(0);
      for(const cmd of [[process.execPath,entry],[b.probe]]){
        const result=Bun.spawnSync(cmd,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe("254 256 2147483648 1 -1\n9223372036854775808 2882400001 -62\n-170141183460469231731687303715884105728 255\n");
      }
      for(const body of ["x<<8","x>>-1","x<<true","x>>0x8u64"])
        expect(()=>emit("fn invalid(x:u8)->u8{"+body+"}")).toThrow(SyntaxError);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);

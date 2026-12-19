import {test,expect} from "bun:test";
import {rvalueFragment} from "../src/codegen-rvalue-fragment";
import {statementFragment} from "../src/codegen-statement-fragment";
import {CompilerInput,Session} from "../src/interface";
import {parse} from "../output/rustc_interface/src/passes.partial";
import {CompilerQueries} from "../src/rustc";

test("regenerate SSA assignments, arithmetic, and checked values",async()=>{
  for(const make of [rvalueFragment,statementFragment]){
    const {ts,target}=await make();
    expect(await Bun.file(target).text()).toBe(ts);
  }
  const dir="compiler/rustc_codegen_ssa/src/mir/";
  const expr=await Bun.file(dir+"rvalue.rs").text();
  await expect(rvalueFragment(expr.replaceAll("bx.sdiv(lhs, rhs)","bx.udiv(lhs, rhs)"))).rejects.toThrow();
  const stmt=await Bun.file(dir+"statement.rs").text();
  await expect(statementFragment(stmt.replaceAll("cg_place.storage_dead(bx)","cg_place.storage_live(bx)"))).rejects.toThrow();
});

const assembler=Bun.which("llvm-as-19")??Bun.which("llvm-as");
async function ir(text:string){
  const session=new Session({input:CompilerInput.Str("ops.rs","fn main(){"+text+"}")});
  const queries=new CompilerQueries(session,await parse(session));
  const result=queries.codegen();
  expect(queries.codegen()).toBe(result);
  if(assembler){
    const proc=Bun.spawnSync({cmd:[assembler,"-o","/dev/null","-"],stdin:Buffer.from(result)});
    expect(proc.stderr.toString()).toBe("");
    expect(proc.exitCode).toBe(0);
  }
  return result;
}

test("MIR assignments use LLVM storage and branch on the checked result",async()=>{
  const ll=await ir(`
    let 變數: i32 = 4;
    let mut 變數 = 變數 + 2;
    變數 *= -3;
    let b: bool;
    b = 變數 < 0;
    let _ = !b;
    println!("完成🚀");`);
  for(const inst of ["alloca i32, align 4","store i32 4","load i32","call { i32, i1 } @llvm.sadd.with.overflow.i32",
    "@llvm.smul.with.overflow.i32","extractvalue { i32, i1 }","br i1 ","icmp slt i32",
    "alloca i8, align 1","zext i1 ","trunc i8 ","xor i1 ","@llvm.lifetime.start","@llvm.lifetime.end",
    "call void @exit(i32 101)"])expect(ll).toContain(inst);
});

test("integer guards precede division, shifts and unary negation",async()=>{
  const ll=await ir(`
    let a = -6i128; let s = 1i8; let b = a >> s;
    let d = 2i128; let _ = a / d; let _ = a % d; let _ = -b;
    let u = 10u64; let _ = u / 2; let _ = u % 3; let _ = u >> 1u8;`);
  for(const inst of ["ashr i128","lshr i64","icmp ult i8","zext i8","sdiv i128","srem i128","udiv i64","urem i64",
    "icmp eq i128","sub i128 0,"])expect(ll).toContain(inst);
  expect(ll.indexOf("icmp ult i8")).toBeLessThan(ll.indexOf("ashr i128"));
});

test("LLVM branches preserve short circuit evaluation and float comparisons",async()=>{
  const ll=await ir(`
    let a = 1.5f32 * 2.0; let b = 0.0f64 / 0.0; let nan = b != b;
    let zero = 0; let left = false && 8 / zero > 0;
    let right = true || 8 % zero != 0; let _ = a >= 3.0 && nan;`);
  for(const inst of ["fmul float","fdiv double","fcmp une double","fcmp oge float",
    "br i1","sdiv i32","srem i32","br label %bb"])expect(ll).toContain(inst);
});

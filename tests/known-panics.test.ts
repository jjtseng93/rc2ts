import {expect,test} from "bun:test";
import {knownPanicsFragment} from "../src/known-panics-fragment";
import {CompilerInput,Session} from "../src/interface";
import {CompilerQueries} from "../src/rustc";
import {parse} from "../output/rustc_interface/src/passes.partial";
import {Body,TyCtxt} from "../src/known-panics";
import {ConstPropagator,ConstPropMode} from "../output/rustc_mir_transform/src/known_panics_lint.partial";

test("regenerate the MIR known panic visitor and guard the shift comparison",async()=>{
  const {target,ts}=await knownPanicsFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const input=await Bun.file("compiler/rustc_mir_transform/src/known_panics_lint.rs").text();
  await expect(knownPanicsFragment(input.replace("b >= left_size.bits()","b > left_size.bits()"))).rejects.toThrow();
});
async function queries(body:string){
  const session=new Session({input:CompilerInput.Str("check.rs","fn main(){"+body+"}")});
  return new CompilerQueries(session,await parse(session));
}
test("known arithmetic failures are reported at the original UTF-8 expression before emitting IR",async()=>{
  const prefix="/* 🎉 🦀 */ let 數=0; let _=";
  const lo=Buffer.byteLength("fn main(){"+prefix);
  for(const [expr,detail] of [
    ["127i8+1","127 + 1"],["0u128-1","0 - 1"],
    ["170141183460469231731687303715884105727i128*2","* 2"],
    ["-(-128i8)","negate"],["1u8<<8u128","shift left"],["1i16>>-1","shift right"],
    ["3/數","by zero"],["1%0","divisor of zero"],["(-128i8) / -1","-128 / -1"],["-128i8 % -1","-128 % -1"]
  ]){
    const q=await queries(prefix+expr+";");
    try{q.codegen();throw Error("did not reject "+expr);}
    catch(e){
      expect(e).toBeInstanceOf(SyntaxError);
      expect(String(e)).toContain(detail);
      expect(String(e)).toContain("at byte "+lo);
    }
  }
});
test("propagate checked pairs and respect borrowed locals and repeated stores",async()=>{
  for(const body of ["let a=125i8;let b=a+2;let c=b+1;", "let mut a=127i8;a+=1;",
    'let x=1u8;println!("{x}");let _=x<<8;']){
    const q=await queries(body);
    expect(()=>q.mir_built()).toThrow("arithmetic_overflow");
  }
  const q=await queries('let mut x=127i8;x+=1;let a=3;let mut b=1;b=2;println!("{x} {}",a+b);');
  const mir=q.mir_built();
  const body=new Body(mir,q.resolver_for_lowering().functions[0].id.hir_id);
  const lint=new ConstPropagator(body,new TyCtxt(true));
  lint.visit_body(body);
  expect(mir.var_debug_info.map(info=>lint.can_const_prop.get(info.value.local))).toEqual([
    ConstPropMode.NoPropagation,ConstPropMode.FullConstProp,ConstPropMode.OnlyInsideOwnBlock
  ]);
  expect(q.codegen()).toContain("@llvm.sadd.with.overflow.i8");
});
test("only reachable operands of short-circuit expressions are visited",async()=>{
  for(const cond of ["false &&","true ||","(1+2==3) ||","(1.0f32 < -1.0) &&","(0.0f64/0.0 != 0.0) ||"]){
    const q=await queries("let z=0;let _="+cond+"(3/z>0);");
    expect(()=>q.mir_built()).not.toThrow();
  }
  for(const cond of ["true &&","false ||","(2i8*3==6) &&"]){
    const q=await queries("let _="+cond+"(2%0==1);");
    expect(()=>q.codegen()).toThrow("unconditional_panic");
  }
});
test("the real driver rejects proven panics independently of runtime overflow switches",()=>{
  for(const flags of [[],["-O"],["-C","overflow-checks=off"]]){
    for(const [body,lint] of [["let _=255u8+1;","arithmetic_overflow"],["let x=1;let y=1;let _=3/(x-y);","unconditional_panic"]]){
      const run=Bun.spawnSync({cmd:[process.execPath,"rustc.ts","-","--emit=llvm-ir=-",...flags],
        stdin:Buffer.from("fn main(){"+body+"}")});
      expect(run.exitCode).toBe(1);
      expect(run.stdout.length).toBe(0);
      expect(run.stderr.toString()).toContain(lint);
    }
  }
});

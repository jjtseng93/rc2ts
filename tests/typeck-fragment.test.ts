import {expect,test} from "bun:test";
import {typeckOpFragment} from "../src/typeck-op-fragment";
import {typeckExprFragment} from "../src/typeck-expr-fragment";
import {checksFragment} from "../src/typeck-checks-fragment";
import {calleeFragment} from "../src/typeck-callee-fragment";
import {fallbackFragment} from "../src/typeck-fallback-fragment";
import {lowerParsed} from "../src/driver";
import {CompilerInput,Session} from "../src/interface";
import {parse} from "../output/rustc_interface/src/passes.partial";
import {TyCtxt} from "../src/thir-cx";

test("all projected type checking methods regenerate from rustc_hir_typeck",async()=>{
  for(const generate of [typeckOpFragment,typeckExprFragment,checksFragment,calleeFragment,fallbackFragment]){
    const {target,ts}=await generate();
    expect(await Bun.file(target).text()).toBe(ts);
  }
  const source=await Bun.file("compiler/rustc_hir_typeck/src/fallback.rs").text();
  await expect(fallbackFragment(source.replaceAll("self.tcx.types.i32","self.tcx.types.i16"))).rejects.toThrow("upstream");
  const expr=await Bun.file("compiler/rustc_hir_typeck/src/expr.rs").text();
  const change=expr.replace("self.check_expr_binop(expr, op, lhs, rhs, expected)","self.check_expr_binop(expr, op, rhs, lhs, expected)");
  expect((await typeckExprFragment(change)).ts).toContain("check_expr_binop(expr, k.op, k.rhs, k.lhs, expected)");
});

async function check(source:string){
  const sess=new Session({input:CompilerInput.Str("types.rs","fn main() { "+source+" }")});
  const fn=lowerParsed(sess,await parse(sess)).functions[0];
  const results=new TyCtxt(fn).typeck(fn.id.hir_id.owner.def_id);
  const body=fn.body.value;
  if(body.kind.tag!=="Block")throw Error("expected main block");
  expect(results.expr_ty(body)).toBe("()");
  return body.kind.block.stmts.map(s=>{
    if(s.kind.tag!=="Let")return s.kind.tag==="Item"?"item":results.expr_ty(s.kind.statement);
    const local=s.kind.local;
    const ty=results.node_type(local.hir_id);
    expect(results.node_type(local.pat.hir_id)).toBe(ty);
    if(local.init)expect(results.expr_ty(local.init)).toBe(ty);
    return ty;
  });
}

test("fallback resolves unsuffixed integers and floats after checking all uses",async()=>{
  expect(await check('let a=10; let b=20; println!("{}",a+b);')).toEqual(["i32","i32","()"]);
  expect(await check("let a=1; let b=a; let _:u64=b+1; let x=1.; let y=1.5e-3; let _:f32=y;"))
    .toEqual(["u64","u64","u64","f64","f32","f32"]);
  expect(await check("let n; n=4; let n=n>1; let s=\"中文🦀\"; let t=s;")).toEqual(["i32","()","bool","&str","&str"]);
  expect(await check("let x:_=true; let y:_=25;")).toEqual(["bool","i32"]);
});

test("formatter requirements use inferred types and the argument's UTF-8 offset",async()=>{
  const prefix='/* 🦀 */ println!("👩🏽‍💻 {:x}", ';
  const lo=Buffer.byteLength("fn main() { "+prefix);
  await expect(check(prefix+'true);')).rejects.toThrow("LowerHex is not implemented for bool at byte "+lo);
  await expect(check('let x=1.0; println!("{x} {x:b}");')).rejects.toThrow("Binary is not implemented for f64");
  await expect(check('let x=false;println!("{x:e}");')).rejects.toThrow("E0277");
  await expect(check('println!("{:?}","str");')).rejects.toThrow("unsupported format Debug");
  expect(await check('let x=2; println!("{x:b} {x:?}"); let y:u8=x;')).toEqual(["u8","()","u8"]);
});

test("operators preserve widths, constrain operands and return booleans or unit",async()=>{
  expect(await check('let mut 數=0x7f_i8; 數=-1; 數+=3; 數<<=2u32; let a=!(數 > -2) || true; println!("{數} {a}");'))
    .toEqual(["i8","()","()","()","bool","()"]);
  expect(await check("let mut x:u128=3; x>>=1i8; let y=!x^7; let _=y>=1;")).toEqual(["u128","()","u128","bool"]);
  expect(await check("let x=12f32; let y=x%-0.5; let a=x==y; let b=a&true;")).toEqual(["f32","f32","bool","bool"]);
});

test("type errors reject mismatches, bad operators, out-of-order initialization and assignment",async()=>{
  for(const [body,code] of [
    ["let x:i32=true;","E0308"],["let x=1u8+2u16;","E0308"],["let x=1.0f32+1.0f64;","E0308"],
    ["let x=1; x=2;","E0384"],["let x:u8=3; x+=1;","E0384"],["let x; x=1; x=2;","E0384"],
    ["let x:i8; let y=x;","E0381"],["let mut x:usize; x+=1;","E0381"],["let x;","E0282"],
    ["let mut x=1u8; x=true;","E0308"],["let mut x=0u8; x+=-1;","E0600"],["let x=-1; let y:u8=x;","E0600"],
    ["let x=1+true;","E0277"],["let x=1.0|3.0;","E0277"],["let x=1<false;","E0308"],
    ["let x=1&&true;","E0308"],["let x=-false;","E0600"],["let x=!1.25;","E0600"],
    ["1=2;","E0070"],['println!("🦀 {}",true+4);',"E0277"]
  ]){
    await expect(check(body)).rejects.toThrow(code);
  }
});

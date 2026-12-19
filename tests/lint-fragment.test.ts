import {expect,test} from "bun:test";
import {abiIntegerFragment} from "../src/abi-integer-fragment";
import {lintLiteralFragment} from "../src/lint-literal-fragment";
import {typeLimitsFragment} from "../src/lint-types-fragment";
import {IntegerImpl} from "../output/rustc_abi/src/lib.partial";
import {floatValue} from "../src/scalar";
import {TypeckResults} from "../src/thir-cx";
import {CompilerInput,Session} from "../src/interface";
import {parse} from "../output/rustc_interface/src/passes.partial";
import {lowerParsed} from "../src/driver";

test("regenerate the signed and unsigned bounds and comparison lints",async()=>{
  for(const generate of [abiIntegerFragment,lintLiteralFragment,typeLimitsFragment]){
    const {ts,target}=await generate();
    expect(await Bun.file(target).text()).toBe(ts);
  }
  const src=await Bun.file("compiler/rustc_lint/src/types.rs").text();
  const changed=src.replace("v > min && v <= max","v >= min && v <= max");
  expect((await typeLimitsFragment(changed)).ts).toContain("hir.BinOpKind.Lt, v >= min && v <= max");
});

async function lint(text:string){
  const sess=new Session({input:CompilerInput.Str("bounds.rs","fn main(){"+text+"}")});
  const fn=lowerParsed(sess,await parse(sess)).functions[0],res=new TypeckResults();
  res.check_expr_has_type_or_error(fn.body.value,res.tcx.types.unit);
  res.type_inference_fallback();
  res.check_limits();
  return res.warnings;
}

test("integer boundaries and exact suggestions keep all 128 bits",async()=>{
  for(const bits of [8,16,32,64,128]){
    const top=1n<<BigInt(bits-1),umax=top*2n-1n;
    const size=IntegerImpl.fit_signed(-top);
    expect(IntegerImpl.signed_min(size)).toBe(-top);
    expect(IntegerImpl.signed_max(size)).toBe(top-1n);
    expect(IntegerImpl.size(size)).toBe(bits/8);
    expect(IntegerImpl.fit_unsigned(umax)).toBe(size);
    expect(await lint("let a = -("+top+"i"+bits+"); let b="+(top-1n)+"i"+bits+"; let c="+umax+"u"+bits+";")).toEqual([]);
    await expect(lint("let n="+top+"i"+bits+";")).rejects.toThrow("consider using u"+bits);
    await expect(lint("let n=-"+(top+1n)+"i"+bits+";")).rejects.toThrow("literal out of range");
    if(bits<128)await expect(lint("let n="+(umax+1n)+"u"+bits+";")).rejects.toThrow("literal out of range");
  }
  expect(await lint("let a=-9223372036854775808isize; let b=0xffff_ffff_ffff_ffffusize;")).toEqual([]);
  await expect(lint("let a=18446744073709551616usize;")).rejects.toThrow("literal out of range");
  await expect(lint("let a=256; let _:u8=a;")).rejects.toThrow("literal out of range");
  await expect(lint("let a=2147483648;")).rejects.toThrow("i32");
  await expect(lint("let a=-128i8; let b=128i8;")).rejects.toThrow("found 128");
});

test("type limit warnings preserve the comparison direction and are non-fatal",async()=>{
  const warnings=await lint("let n=1u8; let _=n<0; let _=0>n; let _=n<=255; let _=255>=n; let _=n>=1; let _=n==0;");
  expect(warnings.length).toBe(4);
  for(const message of warnings)expect(message).toContain("unused_comparisons");
  expect(await lint("let n=1i8; let _=n<127; let _=127>n; let _=n>0; let _=n!=127;")).toEqual([]);
});

test("f32 literals round directly to the nearest representable value including ties and subnormals",async()=>{
  const above=1+2**-23;
  expect(floatValue("1.000000059604644775390625",32)).toBe(1);
  expect(floatValue("1.00000005960464477539062500001",32)).toBe(above);
  expect(floatValue("1.0000001788139343261718749999999",32)).toBe(above);
  expect(floatValue("7.0064923216240853547e-46",32)).toBe(2**-149);
  expect(floatValue("3.4028235677973366163e38",32)).toBe((2-2**-23)*2**127);
  expect(await lint("let a=3.4028235677973366163e38f32; let b=1.7976931348623157e308;")).toEqual([]);
  await expect(lint("let a=3.4028235677973366164e38f32;")).rejects.toThrow("f32");
  await expect(lint("let a=1e999;")).rejects.toThrow("f64");
  await expect(lint("let a=1f16;")).rejects.toThrow("E0658");
});

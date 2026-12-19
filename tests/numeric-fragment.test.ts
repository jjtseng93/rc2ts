import {expect,test} from "bun:test";
import {numericFragment} from "../src/numeric-fragment";
import {IntTy,IntTyImpl,UintTy,UintTyImpl,FloatTy,FloatTyImpl,Mutability,MutabilityImpl} from "../output/rustc_ast_ir/src/lib.partial";

test("scalar names, integer widths and mutability are regenerated from rustc_ast_ir",async()=>{
  const result=await numericFragment();
  expect(await Bun.file(result.target).text()).toBe(result.ts);
  const rs=await Bun.file("compiler/rustc_ast_ir/src/lib.rs").text();
  expect((await numericFragment(rs.replace("IntTy::I64 => 64,","IntTy::I64 => 63,"))).ts).toContain("IntTy.I64, 63");
  expect(MutabilityImpl.invert(Mutability.Mut)).toBe(Mutability.Not);
  expect(MutabilityImpl.prefix_str(Mutability.Mut)).toBe("mut ");
  expect(MutabilityImpl.ref_prefix_str(Mutability.Not)).toBe("&");
});

test("integer signedness and target pointer widths stay independent of the Bun host",()=>{
  for(let i=IntTy.Isize;i<=IntTy.I128;i++){
    const u=IntTyImpl.to_unsigned(i);
    const width=i===IntTy.Isize?null:2**(i+2);
    expect(UintTyImpl.to_signed(u)).toBe(i);
    expect(IntTyImpl.name_str(i)).toBe("i"+(width??"size"));
    expect(UintTyImpl.name_str(u)).toBe("u"+(width??"size"));
    expect(IntTyImpl.bit_width(i)).toBe(width);
    expect(UintTyImpl.bit_width(u)).toBe(width);
    for(const bits of [16,32,64]){
      expect(IntTyImpl.bit_width(IntTyImpl.normalize(i,bits))).toBe(width??bits);
      expect(UintTyImpl.bit_width(UintTyImpl.normalize(u,bits))).toBe(width??bits);
    }
  }
  expect(()=>UintTyImpl.normalize(UintTy.Usize,8)).toThrow();
  for(let f=FloatTy.F16;f<=FloatTy.F128;f++){
    expect(FloatTyImpl.name_str(f)).toBe("f"+(2**(f+4)));
    expect(FloatTyImpl.bit_width(f)).toBe(2**(f+4));
  }
});

import {test,expect} from "bun:test";
import {GenericCx,Immediate,Layout,OverflowOp,llvmFloat} from "../src/llvm";
import {SBuilder} from "../output/rustc_codegen_llvm/src/builder.partial";
import {codegenFragment} from "../src/codegen-fragment";

function setup(){
  const cx=new GenericCx();
  const bx=SBuilder.build(cx,SBuilder.append_block(cx,"@check","entry"));
  return {bx,finish(){bx.ret_void();return cx.llmod.render("@check");}};
}
const assembler=Bun.which("llvm-as-19")??Bun.which("llvm-as");
function assemble(ir:string){
  if(!assembler)return;
  const result=Bun.spawnSync({cmd:[assembler,"-o","/dev/null","-"],stdin:Buffer.from(ir)});
  expect(result.stderr.toString()).toBe("");
  expect(result.exitCode).toBe(0);
}
test("LLVM scalar storage and boolean register conversions",()=>{
  const {bx,finish}=setup();
  for(const ty of ["i8","u16","i32","usize","u128","bool","f32","f64"]){
    const layout=new Layout(ty);
    const ptr=bx.alloca_with_ty(layout);
    const input=new Immediate(layout.immediate,layout.is_floating_point()?llvmFloat("0.1",layout.scalar.width):"1");
    bx.store(bx.from_immediate(input),ptr,layout.align);
    const read=bx.to_immediate_scalar(bx.load(layout.memory,ptr,layout.align),layout);
    expect(read.ty).toBe(layout.immediate);
    if(layout.is_floating_point())bx.fneg(read);
    else bx.not(read);
  }
  const ir=finish();
  expect(ir).toContain("alloca i128, align 16");
  expect(ir).toContain("zext i1 1 to i8");
  expect(ir).toContain("trunc i8");
  expect(ir).toContain("store float 0x3FB99999A0000000");
  expect(llvmFloat("-0.0",64)).toBe("0x8000000000000000");
  assemble(ir);
});

test("LLVM checked arithmetic preserves width, signedness and result order",()=>{
  const {bx,finish}=setup();
  for(const ty of ["i8","u8","i16","u16","i32","u32","i64","u64","i128","u128"]){
    const layout=new Layout(ty);
    for(const op of [OverflowOp.Add,OverflowOp.Sub,OverflowOp.Mul]){
      const [val,of]=bx.checked_binop(op,layout,new Immediate(layout.immediate,"1"),new Immediate(layout.immediate,"2"));
      expect(val.ty).toBe(layout.immediate);
      expect(of.ty).toBe("i1");
    }
  }
  const ir=finish();
  expect(ir).toContain("llvm.ssub.with.overflow.i8");
  expect(ir).toContain("llvm.umul.with.overflow.i128");
  expect(ir).toContain("icmp ult i16");
  expect(ir).not.toContain("llvm.uadd.with.overflow");
  assemble(ir);
});

test("changed checked operation or LLVM macro target stops regeneration",async()=>{
  const source=await Bun.file("compiler/rustc_codegen_llvm/src/builder.rs").text();
  await expect(codegenFragment("builder",source.replace("add(a, b) => LLVMBuildAdd","add(a, b) => LLVMBuildSub"))).rejects.toThrow();
  await expect(codegenFragment("builder",source.replaceAll("IntPredicate::IntULT, add, lhs","IntPredicate::IntULT, lhs, add"))).rejects.toThrow();
});

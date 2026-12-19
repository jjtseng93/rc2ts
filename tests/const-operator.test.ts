import {expect,test} from "bun:test";
import {constOperatorFragment} from "../src/const-operator-fragment";
import {BinOp,UnOp,ImmTy} from "../src/const-scalar";
import {InterpCx} from "../output/rustc_const_eval/src/interpret/operator.partial";

const ecx=new InterpCx();
const num=(ty:string,n:bigint|number)=>ImmTy.constant(ty,String(n))!;
test("regenerate the scalar operator interpreter and reject a changed comparison",async()=>{
  const {target,ts}=await constOperatorFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const input=await Bun.file("compiler/rustc_const_eval/src/interpret/operator.rs").text();
  await expect(constOperatorFragment(input.replaceAll("Le => l <= r","Le => l < r"))).rejects.toThrow();
});
test("integer interpretation uses signedness at each MIR width, including 128-bit products",()=>{
  for(const bits of [8,16,32,64,128])for(const signed of [true,false]){
    const name=(signed?"i":"u")+bits;
    const end=1n<<BigInt(bits-Number(signed)),min=signed?-end:0n,max=end-1n;
    const operand=(n:bigint)=>num(name,n);
    for(const [op,fn] of [
      [BinOp.AddWithOverflow,(x:bigint,y:bigint)=>x+y],
      [BinOp.SubWithOverflow,(x:bigint,y:bigint)=>x-y],
      [BinOp.MulWithOverflow,(x:bigint,y:bigint)=>x*y],
    ] as const){
      for(const x of [min,min+1n,0n,1n,max-1n,max])for(const y of [min,0n,1n,2n,max]){
        const [v,o]=ecx.binary_op(op,operand(x),operand(y))!.to_pair();
        const exact=fn(x,y);
        expect(v.scalar.int).toBe((signed?BigInt.asIntN:BigInt.asUintN)(bits,exact));
        expect(o.to_bool()).toBe(exact<min || exact>max);
      }
    }
    expect(ecx.binary_op(BinOp.Lt,operand(min),operand(max))!.to_bool()).toBe(true);
    expect(ecx.binary_op(BinOp.Div,operand(max),operand(0n))).toBeNull();
    expect(ecx.binary_op(BinOp.Rem,operand(max),operand(0n))).toBeNull();
    if(signed){
      expect(ecx.binary_op(BinOp.Div,operand(min),operand(-1n))).toBeNull();
      expect(ecx.binary_op(BinOp.Rem,operand(min),operand(-1n))).toBeNull();
    }
    expect(ecx.binary_op(BinOp.BitXor,operand(min),operand(max))!.scalar.int).toBe(signed?-1n:max);
    expect(ecx.unary_op(UnOp.Not,operand(max)).scalar.int).toBe(min);
  }
});
test("constant shifts use the left width and the full right operand",()=>{
  for(const rhs of [num("i8",-1),num("u128",(1n<<128n)-1n)]){
    expect(ecx.binary_op(BinOp.Shr,num("i8",-128),rhs)!.scalar.int).toBe(-1n);
    expect(ecx.binary_op(BinOp.Shl,num("u8",1),rhs)!.scalar.int).toBe(128n);
  }
});
test("floating and boolean conditions retain f32 rounding and unordered comparisons",()=>{
  const a=num("f32",2**24);
  expect(ecx.binary_op(BinOp.Add,a,num("f32",1))!.scalar.float).toBe(2**24);
  const zero=num("f64",0);
  const nan=ecx.binary_op(BinOp.Div,zero,zero)!;
  expect(nan.scalar.float).toBeNaN();
  const yes=ecx.binary_op(BinOp.Ne,nan,nan)!;
  expect(yes.to_bool()).toBe(true);
  expect(ecx.binary_op(BinOp.Eq,nan,nan)!.to_bool()).toBe(false);
  expect(ecx.binary_op(BinOp.BitXor,yes,ecx.unary_op(UnOp.Not,yes))!.to_bool()).toBe(true);
});
test("the interpreter checks operand types before applying primitive operators",()=>{
  const boolean=ImmTy.from_bool(true),float=num("f64",3),int=num("i8",2);
  expect(()=>ecx.unary_op(UnOp.Neg,boolean)).toThrow("Invalid bool op");
  expect(()=>ecx.unary_op(UnOp.Not,float)).toThrow("Invalid float op");
  expect(()=>ecx.unary_op(UnOp.Neg,num("u8",0))).toThrow("Invalid unsigned integer op");
  expect(()=>ecx.binary_op(BinOp.Add,boolean,boolean)).toThrow("Invalid operation on bool");
  expect(()=>ecx.binary_op(BinOp.BitOr,float,float)).toThrow("invalid float op");
  expect(()=>ecx.binary_op(BinOp.Mul,int,num("u8",2))).toThrow("invalid asymmetric binary op");
  expect(()=>ecx.binary_op(BinOp.Add,int,float)).toThrow("Unexpected types for BinOp");
});

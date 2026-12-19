import {test,expect} from "bun:test";
import {asPlaceFragment,asRvalueFragment} from "../src/mir-local-fragment";
import {mirScopeFragment} from "../src/mir-scope-fragment";
import {mirTerminatorFragment} from "../src/mir-terminator-fragment";
import {Builder} from "../output/rustc_mir_build/src/builder/expr/into.partial";
import {Thir} from "../output/rustc_middle/src/thir.partial";
import {BinOp,Operand} from "../src/mir-builder";
import {DUMMY_SP} from "../src/parse-compat";
import {panic_function} from "../output/rustc_middle/src/mir/terminator.partial";

test("regenerate MIR places, checked values, scopes and panic selection",async()=>{
  for(const make of [asPlaceFragment,asRvalueFragment,mirScopeFragment,mirTerminatorFragment]){
    const {target,ts}=await make();
    expect(await Bun.file(target).text()).toBe(ts);
  }
  const file="compiler/rustc_mir_build/src/builder/expr/as_rvalue.rs";
  const source=await Bun.file(file).text();
  await expect(asRvalueFragment(source.replaceAll("Operand::Move(is_zero), false","Operand::Move(is_zero), true"))).rejects.toThrow();
});

function binary(op:BinOp,ty:string,checked:boolean,rhs=ty){
  const builder=new Builder(Thir.new({tag:"Fn",data:{inputs:[],output:"()"}}),checked);
  const start=builder.cfg.start_new_block();
  const result=builder.build_binary_op(start,op,DUMMY_SP,ty,
    Operand.const_from_scalar(ty,5,DUMMY_SP),Operand.const_from_scalar(rhs,1,DUMMY_SP));
  const guards=builder.diverging.map(bb=>{
    const k=builder.cfg.assert_terminator(bb).kind;
    if(k.tag!=="Assert")throw Error("expected assert");
    expect(k.target).toBe(bb+1);
    return {expected:k.expected,message:panic_function(k.msg)};
  });
  expect(result.block).toBe(guards.length);
  return {guards,result:result.value,locals:builder.local_decls,statements:builder.cfg.statements_mut(start)};
}

test("checked arithmetic tests the overflow field and uses the result field",()=>{
  for(const op of [BinOp.Add,BinOp.Sub,BinOp.Mul]){
    const checked=binary(op,"u128",true);
    expect(checked.locals).toEqual(["()","(u128, bool)"]);
    expect(checked.result).toMatchObject({tag:"Use",operand:{tag:"Move",data:{local:1,projection:[{index:0,ty:"u128"}]}}});
    expect(checked.guards).toHaveLength(1);
    expect(checked.guards[0].expected).toBe(false);
    expect(checked.guards[0].message).toContain("overflow");
    expect(binary(op,"i64",false).result).toMatchObject({tag:"BinaryOp",op});
    expect(binary(op,"f32",true).guards).toEqual([]);
  }
});

test("division, remainder and overshift have distinct mandatory and optional checks",()=>{
  for(const op of [BinOp.Div,BinOp.Rem]){
    for(const checked of [true,false]){
      const signed=binary(op,"i8",checked);
      expect(signed.guards.map(g=>g.expected)).toEqual([false,false]);
      expect(signed.guards[0].message).toContain("zero");
      expect(signed.guards[1].message).toContain("overflow");
      expect(binary(op,"usize",checked).guards).toHaveLength(1);
      expect(binary(op,"f64",checked).guards).toHaveLength(0);
    }
  }
  for(const op of [BinOp.Shl,BinOp.Shr]){
    const shift=binary(op,"i128",true,"i8");
    expect(shift.guards[0].expected).toBe(true);
    expect(shift.statements[0].kind).toMatchObject({tag:"Assign",data:[{local:1},{tag:"Cast",ty:"u8"}]});
    expect(binary(op,"i128",false,"u8").guards).toEqual([]);
  }
});

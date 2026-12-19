import {test,expect} from "bun:test";
import {mirSyntax,mirBlocks,mirCfg} from "../src/mir-fragment";
import {CFG} from "../output/rustc_mir_build/src/builder/cfg.partial";
import {SourceInfo} from "../src/mir-cfg";
import {DUMMY_SP} from "../src/parse-compat";
import {CallSource} from "../output/rustc_middle/src/mir/syntax.partial";

test("regenerate MIR syntax, block data and CFG from rustc",async()=>{
  for(const generate of [mirSyntax,mirBlocks,mirCfg]){
    const {target,ts}=await generate();
    expect(await Bun.file(target).text()).toBe(ts);
  }
  const src=await Bun.file("compiler/rustc_mir_build/src/builder/cfg.rs").text();
  expect((await mirCfg(src.replace("new(), false","new(), true"))).ts).not.toContain("new(), false");
  await expect(mirCfg(src.replace("*is_cleanup,","false,"))).rejects.toThrow();
});

test("a block requires exactly one terminator and preserves its cleanup flag",()=>{
  const cfg=new CFG(),source=SourceInfo.outermost(DUMMY_SP);
  const a=cfg.start_new_block(),b=cfg.start_new_block(),c=cfg.start_new_cleanup_block();
  expect(()=>cfg.assert_terminator(a)).toThrow("unterminated");
  expect(()=>cfg.into_basic_blocks()).toThrow("unterminated");
  const next=cfg.goto(a,source,b);
  expect(()=>cfg.terminate(a,source,{tag:"Return"})).toThrow("already terminated");
  expect(cfg.assert_terminator_mut(a)).toBe(next);
  cfg.terminate(b,source,{tag:"Return"});
  cfg.terminate(c,source,{tag:"Unreachable"});
  const blocks=cfg.into_basic_blocks();
  expect(blocks.get(a).terminator.kind).toMatchObject({tag:"Goto",target:b,loop_hint_attrs:[]});
  expect(blocks.get(c).is_cleanup).toBe(true);
  expect(blocks.get(b).is_cleanup).toBe(false);
  expect(()=>cfg.assert_terminator(3)).toThrow();
});

test("MIR call retains destination, successor and argument span",()=>{
  const cfg=new CFG(),source=SourceInfo.outermost(DUMMY_SP);
  const a=cfg.start_new_block(),b=cfg.start_new_block();
  const call=cfg.terminate(a,source,{tag:"Call",target:b,call_source:CallSource.Normal,
    func:{tag:"Constant",data:{span:DUMMY_SP,user_ty:null,const_:{ty:"f",value:null}}},
    args:[{node:{tag:"Move",data:{local:1,projection:[]}},span:DUMMY_SP}],
    destination:{local:0,projection:[]},unwind:{tag:"Continue"},fn_span:DUMMY_SP});
  cfg.terminate(b,source,{tag:"Return"});
  expect(cfg.into_basic_blocks().get(a).terminator).toBe(call);
});

import {Statement,StatementKind,WithRetag} from "../src/mir-cfg";
import {Place} from "../src/mir-builder";

test("MIR stores a typed constant between the storage boundaries of a local",()=>{
  const cfg=new CFG(),source=SourceInfo.outermost(DUMMY_SP),bb=cfg.start_new_block();
  const place=Place.from(1),constant={span:DUMMY_SP,user_ty:null,const_:{ty:"i128",value:"170141183460469231731687303715884105727"}};
  cfg.push(bb,Statement.new(source,StatementKind.StorageLive(1)));
  cfg.push_assign_constant(bb,source,place,constant);
  cfg.terminate(bb,source,{tag:"Return"});
  cfg.push(bb,Statement.new(source,StatementKind.StorageDead(1)));
  const stmts=cfg.into_basic_blocks().get(bb).statements;
  expect(stmts.map(stmt=>stmt.kind.tag)).toEqual(["StorageLive","Assign","StorageDead"]);
  expect(stmts[1].kind).toMatchObject({data:[place,{tag:"Use",operand:{tag:"Constant",data:constant},retag:WithRetag.Yes}]});
});

import {mirStatementFragment} from "../src/mir-statement-fragment";
import {BinOp} from "../output/rustc_middle/src/mir/syntax.partial";
import {ty,is_overflowing,wrapping_to_overflowing,overflowing_to_wrapping,to_hir_binop} from "../output/rustc_middle/src/mir/statement.partial";

test("checked and wrapping MIR operations share the source operator",async()=>{
  const {ts,target}=await mirStatementFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  for(const op of [BinOp.Add,BinOp.Sub,BinOp.Mul]){
    const checked=wrapping_to_overflowing(op)!;
    expect(is_overflowing(checked)).toBe(true);
    expect(overflowing_to_wrapping(checked)).toBe(op);
    expect(to_hir_binop(checked)).toBe(to_hir_binop(op));
  }
  expect(wrapping_to_overflowing(BinOp.Div)).toBeNull();
  expect(is_overflowing(BinOp.Add)).toBe(false);
});

test("MIR result types preserve the left shift type and form checked pairs",()=>{
  const tcx={types:{bool:"bool"}};
  expect(ty(BinOp.Shr,tcx,"i128","u8")).toBe("i128");
  expect(ty(BinOp.MulWithOverflow,tcx,"u16","u16")).toBe("(u16, bool)");
  expect(ty(BinOp.Add,tcx,"f64","f64")).toBe("f64");
  expect(ty(BinOp.Lt,tcx,"f32","f32")).toBe("bool");
  expect(()=>ty(BinOp.Add,tcx,"i16","u16")).toThrow();
  expect(()=>ty(BinOp.Cmp,tcx,"u8","u8")).toThrow();
});

import {test,expect} from "bun:test";
import {lowerCrate} from "../src/driver";
import {thirFragment} from "../src/thir-fragment";
import {thirCxFragment} from "../src/thir-cx-fragment";
import {TyCtxt} from "../src/thir-cx";
import {thir_body} from "../output/rustc_mir_build/src/thir/cx/mod.partial";
import type {ExprId} from "../output/rustc_middle/src/thir.partial";

test("regenerate THIR definitions and mirroring methods from the compiler tree",async()=>{
  for(const result of [thirFragment(),thirCxFragment("mod"),thirCxFragment("expr"),thirCxFragment("block")]){
    const {target,ts}=await result;
    expect(await Bun.file(target).text()).toBe(ts);
  }
  const definitions=await Bun.file("compiler/rustc_middle/src/thir.rs").text();
  expect((await thirFragment(definitions.replace("pub targeted_by_break: bool","pub different: bool"))).ts).toContain("different: bool");
  const expr=await Bun.file("compiler/rustc_mir_build/src/thir/cx/expr.rs").text();
  const changed=expr.replace("Literal { lit, neg: false }","Literal { lit, neg: true }");
  expect((await thirCxFragment("expr",changed)).ts).toContain("neg: true");
  await expect(thirCxFragment("expr",expr.replaceAll("fn_span: expr.span,","fn_span: other,"))).rejects.toThrow();
});

test("follow scopes from main to the actual THIR string argument",async()=>{
  const {functions:[fn]}=await lowerCrate("examples/hello.rs");
  const tcx=new TyCtxt(fn);
  expect(()=>thir_body(tcx,{local_def_index:99})).toThrow("body owner");
  const {thir,expr}=thir_body(tcx,fn.id.hir_id.owner.def_id);
  expect(thir.body_type).toEqual({tag:"Fn",data:{inputs:[],output:"()"}});
  expect(thir.blocks.raw.length).toBe(2);
  expect(thir.stmts.raw.length).toBe(2);
  expect(thir.exprs.raw.length).toBe(14);
  function unwrap(id:ExprId){
    const scoped=thir.exprs.get(id);
    if(scoped.kind.tag!=="Scope")throw Error("scope");
    expect(scoped.kind.hir_id.owner).toEqual(fn.id.hir_id.owner);
    expect(scoped.kind.value).toBeLessThan(id);
    const inner=thir.exprs.get(scoped.kind.value);
    expect(inner.ty).toBe(scoped.ty);
    expect(inner.temp_scope_id).toBe(scoped.kind.region_scope.local_id);
    return inner;
  }
  function statement(id:ExprId){
    const {kind}=unwrap(id);
    if(kind.tag!=="Block")throw Error("block");
    const block=thir.blocks.get(kind.block);
    expect(block.safety_mode.tag).toBe("Safe");
    expect(block.expr).toBeNull();
    expect(block.stmts.length).toBe(1);
    return thir.stmts.get(block.stmts[0]).kind.expr;
  }
  function argument(id:ExprId,name:string,result:string){
    const {kind,ty}=unwrap(id);
    if(kind.tag!=="Call")throw Error("call");
    expect(kind.from_hir_call).toBe(true);
    expect(kind.ty).toBe(name);
    expect(ty).toBe(result);
    expect(kind.args.length).toBe(1);
    expect(kind.args[0]).toBeLessThan(kind.fun);
    const fun=unwrap(kind.fun);
    expect(fun.kind.tag).toBe("ZstLiteral");
    expect(fun.ty).toBe(name);
    return kind.args[0];
  }
  const format=argument(statement(statement(expr)),"std::io::stdio::_print","()");
  const literal=unwrap(argument(format,"core::fmt::Arguments::from_str","core::fmt::Arguments"));
  if(literal.kind.tag!=="Literal")throw Error("literal");
  expect(literal.ty).toBe("&str");
  expect(literal.kind.lit.node.first).toBe("Hello, world!\n");
  expect(literal.kind.neg).toBe(false);
});

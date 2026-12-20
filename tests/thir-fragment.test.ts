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
  const {functions:[fn]}=await lowerCrate("tests/fixtures/hello.rs");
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
    const s=thir.stmts.get(block.stmts[0]).kind;
    if(s.tag!=="Expr")throw Error("expected expression");
    return s.expr;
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

import {thirPatternFragment} from "../src/thir-pattern-fragment";
import {Mutability} from "../output/rustc_ast_ir/src/lib.partial";
import {parse} from "../output/rustc_interface/src/passes.partial";
import {CompilerInput,Session} from "../src/interface";
import {lowerParsed} from "../src/driver";

async function mirror(source:string){
  const sess=new Session({input:CompilerInput.Str("locals.rs","fn main(){ "+source+" }")});
  const fn=lowerParsed(sess,await parse(sess)).functions[0];
  return thir_body(new TyCtxt(fn),fn.id.hir_id.owner.def_id).thir;
}

test("THIR let bindings retain annotations, scope, mode and initialization",async()=>{
  const {ts,target}=await thirPatternFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const thir=await mirror("let mut 初: _=2u32; let _ = 7; let y:i16;");
  const block=thir.blocks.raw[0];
  const [first,wild,last]=block.stmts.map(id=>thir.stmts.get(id).kind);
  if(first.tag!=="Let" || wild.tag!=="Let" || last.tag!=="Let")throw Error("let");
  expect(first.pattern.kind).toMatchObject({tag:"Binding",mode:Mutability.Mut,name:"初",ty:"u32",is_primary:true});
  expect(first.pattern.extra?.ascriptions[0].annotation).toMatchObject({user_ty:"_",inferred_ty:"u32"});
  expect(first.remainder_scope.data).not.toBe(wild.remainder_scope.data);
  expect(thir.exprs.get(first.initializer!).ty).toBe("u32");
  expect(wild.pattern.kind.tag).toBe("Wild");
  expect(wild.pattern.extra).toBeNull();
  expect(last.initializer).toBeNull();
  expect(last.pattern.kind).toMatchObject({tag:"Binding",mode:Mutability.Not,name:"y",ty:"i16"});
  expect(last.pattern.extra?.ascriptions[0].annotation).toMatchObject({user_ty:"i16",inferred_ty:"i16"});
});

import {BinOp,AssignOp,UnOp} from "../output/rustc_middle/src/mir/syntax.partial";
import {LogicalOp} from "../output/rustc_middle/src/thir.partial";

test("THIR mirrors variable identity, folded negative literals, operators and format argument order",async()=>{
  const thir=await mirror('let mut a=-3i32; let b=20; a=b; a+=2; println!("{1} {0}",a+b,!(a<b)||false);');
  const expressions=thir.exprs.raw;
  const first=thir.stmts.raw[0].kind;
  if(first.tag!=="Let" || first.pattern.kind.tag!=="Binding")throw Error("binding");
  const id=first.pattern.kind.var;
  expect(expressions[0].kind).toMatchObject({tag:"Literal",lit:{node:{first:3n}},neg:true});
  const refs=expressions.filter(e=>e.kind.tag==="VarRef" && e.kind.id.local_id.index()===id.local_id.index());
  expect(refs.map(e=>e.ty)).toEqual(["i32","i32","i32","i32"]);
  expect(expressions.some(e=>e.kind.tag==="Assign")).toBe(true);
  expect(expressions.find(e=>e.kind.tag==="AssignOp")?.kind).toMatchObject({op:AssignOp.AddAssign});
  expect(expressions.filter(e=>e.kind.tag==="Binary").map(e=>e.kind)).toMatchObject([{op:BinOp.Add},{op:BinOp.Lt}]);
  expect(expressions.find(e=>e.kind.tag==="Unary")?.kind).toMatchObject({op:UnOp.Not});
  expect(expressions.find(e=>e.kind.tag==="LogicalOp")?.kind).toMatchObject({op:LogicalOp.Or});
  const tuple=expressions.find(e=>e.kind.tag==="Tuple")!.kind;
  if(tuple.tag!=="Tuple")throw Error("tuple");
  expect(tuple.fields.map(i=>thir.exprs.get(i).ty)).toEqual(["i32","bool"]);
});

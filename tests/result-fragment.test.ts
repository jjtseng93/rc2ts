import {test,expect} from "bun:test";
import {baseFragment} from "../src/base-fragment";
import {expandFragment} from "../src/expand-fragment";
import {DummyResult,ExtCtxt,ExpandResult} from "../output/rustc_expand/src/base.partial";
import {Session,CompilerInput} from "../src/interface";
import {DUMMY_NODE_ID} from "../src/ast";

test("dummy expansion preserves valid empty AST nodes and guaranteed errors",()=>{
  const span={lo:2,hi:7};
  const result=DummyResult.any_valid(span);
  expect(result.make_expr()?.kind).toMatchObject({tag:"Tup",args:[]});
  expect(result.make_pat()?.kind.tag).toBe("Wild");
  expect(result.make_stmts()?.[0].kind.tag).toBe("Expr");
  expect(result.make_ty()?.kind.tag).toBe("Tup");
  expect(result.make_items()).toEqual([]);
  expect(result.make_trait_impl_items()).toEqual([]);
  expect(result.make_crate()).toMatchObject({id:DUMMY_NODE_ID,items:[],is_placeholder:false});
  const error=new SyntaxError("invalid macro");
  const expr=DummyResult.any(span,error).make_expr();
  expect(expr?.kind.tag==="Err"&&expr.kind.data).toBe(error);
  expect(expr?.span).toBe(span);
  expect(ExpandResult.Ready(result)).toEqual({Ready:result});
  expect(ExpandResult.Retry(undefined)).toHaveProperty("Retry");
});

test("trace configuration is per expansion and derives its default from Rust",async()=>{
  const sess=new Session({input:CompilerInput.Str("a","")});
  const data={id:1,lint_node_id:3,is_trailing_mac:false};
  const a=new ExtCtxt(sess,data),b=new ExtCtxt(sess,data);
  expect(a.trace_macros()).toBeFalse();
  a.set_trace_macros(true);
  expect(a.trace_macros()).toBeTrue();
  expect(b.trace_macros()).toBeFalse();
  const expand=await Bun.file("compiler/rustc_expand/src/expand.rs").text();
  expect((await expandFragment(expand.replace("trace_mac: false","trace_mac: true"))).ts).toContain("trace_mac: true");
  const base=await Bun.file("compiler/rustc_expand/src/base.rs").text();
  await expect(baseFragment(base.replace("self.ecfg.trace_mac = x","self.ecfg.trace_mac = !x"))).rejects.toThrow();
  await expect(baseFragment(base.replace("ast::ExprKind::Err(guar)","ast::ExprKind::Other(guar)"))).rejects.toThrow();
});

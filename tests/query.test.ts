import {expect,test} from "bun:test";
import {resolve} from "node:path";
import {CompilerQueries} from "../src/rustc";
import {Session,CompilerInput} from "../src/interface";
import {parse} from "../output/rustc_interface/src/passes.partial";
import {QueryStack} from "../src/query";

async function context(){
  const sess=new Session({input:CompilerInput.File(resolve(import.meta.dir,"../tests/fixtures/hello.rs"))});
  return new CompilerQueries(sess,await parse(sess));
}

test("query providers share results within one compilation only",async()=>{
  const a=await context(),b=await context();
  const mir=a.mir_built();
  expect(a.resolver_for_lowering()).toBe(a.resolver_for_lowering());
  expect(a.codegen()).toContain("Hello");
  expect(a.mir_built()).toBe(mir);
  expect(b.mir_built()).not.toBe(mir);
  expect(b.codegen()).toBe(a.codegen());
});

test("cycles name the dependency chain and a failed provider is not retried",async()=>{
  const stack=new QueryStack();
  stack.enter("outer");stack.enter("a");stack.enter("b");
  expect(()=>stack.enter("a")).toThrow("a -> b -> a");
  class Cyclic extends CompilerQueries {
    calls=0;
    override resolver_for_lowering(){
      this.calls++;
      this.codegen();
      return super.resolver_for_lowering();
    }
  }
  const c=await context(),ctx=new Cyclic(c.sess,c.krate);
  for(let i=0;i<2;i++)expect(()=>ctx.codegen()).toThrow("codegen -> mir_built -> codegen");
  expect(ctx.calls).toBe(1);
});

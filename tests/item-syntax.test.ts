import {expect,test} from "bun:test";
import {rustTokens} from "../src/rust";
import {Groups} from "../src/source-groups";
import {functionHeader,parameter,parts} from "../src/item-syntax";
import {scalarSignature} from "../src/scalar-block";

test("module and program signatures agree on nested types, lifetime parameters and where boundaries",()=>{
  const input=`fn 選擇<'a,T,const N: usize>(
      mut 值: &'a [Pair<T, T>; N], f: fn(T, T) -> T,
    ) -> Result<&'a T, E> where T: Copy, E: From<(T,T)> { todo!() }
    fn next() -> bool { true }`;
  const flat=rustTokens(input),g=new Groups(input);
  const fn=functionHeader(flat,0)!,grouped=functionHeader(g.root,0,g)!;
  for(const key of ["params","generics","result","predicates"] as const){
    const parsed=key==="result"?rustTokens(g.render(grouped.result)):grouped[key].map(p=>rustTokens(g.render(p)));
    expect(parsed).toEqual(fn[key]);
  }
  expect(flat[fn.body]).toBe("{");
  expect(g.body(g.root[grouped.body])[0]).toBe("todo");
  expect(parameter(fn.params[0])).toEqual({name:"值",mutable:true,type:rustTokens("&'a [Pair<T,T>;N]")});
  expect(parts(rustTokens("A<{x < y},T>, (X, Y), B"))).toHaveLength(3);
  expect(scalarSignature(flat,0)).toBeUndefined();
  expect(scalarSignature(rustTokens("fn f(mut a:i32,b: &str,) -> () {}"),0)).toEqual({params:["i32","str"],result:"()"});
});

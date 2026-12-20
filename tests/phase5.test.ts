import {test,expect} from "bun:test";
import {execute} from "./execute";
import {translate} from "../src/translate";
import {compileRust} from "../src/rustc";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

async function rejects(source:string,code:string){
  expect(()=>translate(source)).toThrow(code);
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-types-"));
  try{
    const file=join(dir,"bad.rs");
    await Bun.write(file,source);
    await expect(compileRust(file)).rejects.toThrow(code);
  }finally{rmSync(dir,{recursive:true,force:true});}
}
test("generic enum, const array length, generic impl and two distinct function instances",async()=>{
  const source=await Bun.file(join(import.meta.dir,"../examples/generics.rs")).text();
  const ir=await execute(source,"🦀 42 2\n");
  expect(ir.match(/define internal .*@"crate::/g)?.length).toBe(3);
});
test("unit and payload constructors use the declared names and generic arguments",async()=>{
  await execute(`
    enum Outcome<A,B> { Good(A), Bad(B), Empty }
    fn same<X>(x:X)->X{x}
    fn main(){
      let one:Outcome<i32,bool> = Outcome::Empty;
      let two=Outcome::<i32,bool>::Good(same(8));
      let a=match one {Outcome::Empty=>2,_=>0};
      let b=match two {Outcome::Good(v)=>v,_=>0};
      println!("🧪 {}",same(a)+b);
    }`,"🧪 10\n");
});
test("missing obligations, ambiguous arguments and incompatible array lengths fail in both paths",async()=>{
  await rejects(`trait Show {fn show(&self)->i32;}
    fn require<T>(x:T)->i32 where T:Show {x.show()}
    fn main(){println!("{}",require(4));}`,"E0277");
  await rejects("enum Choice<T>{None,Some(T)} fn main(){let x=Choice::None;}","E0282");
  await rejects("fn f<T>(x:T)->T{x} fn main(){let x=f::<i32,bool>(1);}","E0107");
  await rejects("struct S<const N:usize>{a:[i32;N]} fn main(){let x:S<3> = S{a:[1,2]};}","E0308");
});
test("iterator state changes at runtime and empty producers skip the loop",async()=>{
  const source=await Bun.file(join(import.meta.dir,"../examples/iterator.rs")).text();
  const ir=await execute(source,"🌱 21 7\n");
  expect(ir).toContain("br i1");
  const renamed=source.replaceAll("Option","Step").replaceAll("Some","Yield")
    .replaceAll("None","Done").replaceAll("Item","Output").replaceAll("next","advance")
    .replaceAll("Iterator","Producer").replace("end: 7","end: 1");
  await execute(renamed,"🌱 0 1\n");
  await rejects(source.replace("let mut counter","let counter"),"E0596");
  await rejects(source.replace("-> Option<Self::Item> {","-> Option<bool> {"),"E0308");
});
test("closures pass a borrowed environment or a move snapshot",async()=>{
  const source=await Bun.file(join(import.meta.dir,"../examples/closures.rs")).text();
  await execute(source,"✨ 42 42\n");
  await execute("fn main(){let n=3;let f=|| n+n;println!(\"{}\",f());}","6\n");
  await rejects(source.replace("move ",""),"E0506");
});
test("trait object calls use the chosen receiver and method slot",async()=>{
  const source=await Bun.file(join(import.meta.dir,"../examples/dispatch.rs")).text();
  const ir=await execute(source,"🎯 42 10\n");
  expect(ir).toContain("private constant [2 x [4 x ptr]]");
  expect(ir).toContain("load ptr, ptr %slot");
  expect(ir).toContain("call i32 %method(i32 %arg0)");
  expect(translate(source)).toMatch(/return \[\w+, \w+\]\[\w+\]\(\w+\)/);
  const extra=source.replace("fn score(&self) -> i32;","fn other(&self)->i32; fn score(&self)->i32;")
    .replaceAll("fn score(&self) -> i32 {","fn other(&self)->i32 { self.value } fn score(&self) -> i32 {")
    .replace("input.score()","input.score()+input.other()");
  const multi=await execute(extra,"🎯 63 18\n");
  expect(multi).toContain("i64 %arg1, i64 4");
  await rejects(source.replace(/impl Score for Bonus[^]+?fn evaluate/,"fn evaluate"),"E0277");
});
test("expected type, later inputs and turbofish precede integer fallback",async()=>{
  await execute(`
    enum Cell<T>{Full(T),Empty}
    fn same<T>(x:T)->T{x}
    fn first<T:Copy>(a:T,b:T)->T{a}
    fn main(){
      let x:Cell<u32>=Cell::Full(42);
      let y=match x {Cell::Full(n)=>n,Cell::Empty=>0};
      println!("{} {}",same::<u32>(2),first(42,y));
    }`,"2 42\n");
  await rejects("fn same<T>(x:T)->T{x} fn main(){let x=same::<bool>(1);}","E0308");
});

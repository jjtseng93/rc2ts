import {genericTuple,namedFields} from "../src/generic-tuple";
import {readDirective,type Directives} from "../src/use";
import {expect,test} from "bun:test";
import {rustTokens} from "../src/rust";
import {Groups} from "../src/source-groups";
import {functionHeader,parameter,parts} from "../src/item-syntax";
import {scalarSignature} from "../src/scalar-block";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {mkdtempSync,rmSync} from "node:fs";
import {translate} from "../src/translate";
import {moduleIndex} from "../src/modules";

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

test("private items keep their types and constructors local",()=>{
  const ts=translate(`enum Style { Narrow, Wide }
    struct Stamp;
    struct Data { tag: Style, pub(crate) index: u32 }
    type Slot = u32;
    pub(self) struct Hidden;
    pub fn stamp() -> Stamp { Stamp }`);
  expect(ts).toContain("enum Style");
  expect(ts).toContain("interface Data");
  expect(ts).toContain("type Slot = u32");
  expect(ts).toContain("return new Stamp()");
  expect(ts.match(/^export .*/gm)).toEqual(["export function stamp(): Stamp {"]);
  const program=translate("pub struct Data {pub(crate) n:i32} pub fn read(d:Data)->i32 { d.n } fn main(){}");
  expect(program).toContain("export type Data");
  expect(program).toContain("export function read");
});

test("fields, restricted unit constructors and paths use the defining Rust module",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-private-"));
  try{
    const src=join(dir,"crate"),dest=join(dir,"ts"),path=(file:string)=>join(src,"src",file+".rs");
    const input=`#[path="internal.rs"] mod child;
        pub struct Record { value:u32, pub(super) count:u32, pub(in crate::node) next:u32, pub good:u32 }
        pub(crate) struct Unit;
        pub(self) struct Closed;`;
    await Bun.write(join(src,"Cargo.toml"),'[package]\nname="fixture"\nedition="2024"');
    await Bun.write(path("lib"),"mod node; mod sibling;");
    await Bun.write(path("node"),input);
    await Bun.write(path("internal"),"");
    await Bun.write(path("sibling"),"");
    const index=moduleIndex(src,dest);
    let code:string|undefined;
    function emit(name:string,rs:string){
      const file=path(name),target=index.target(file);
      return translate(rs,target,index.resolver(file,target,()=>code));
    }
    code=emit("node",input);
    expect(code).toContain("export class Unit");
    expect(code).not.toContain("export class Closed");
    const read=(name:string,field:string)=>emit(name,
      "use crate::node::Record; pub fn read(arg: Record)->u32 { arg."+field+" }");
    for(const member of ["value","next","count","good"])expect(read("internal",member)).toContain("return arg."+member);
    for(const member of ["count","good"])expect(read("sibling",member)).toContain("return arg."+member);
    for(const member of ["value","next"])expect(()=>read("sibling",member)).toThrow("私有欄位");
    expect(emit("sibling","use crate::node::Unit; pub fn factory()->Unit{Unit}")).toContain("return new Unit()");
    expect(()=>emit("sibling","use crate::node::Closed; pub fn factory()->Closed{Closed}")).toThrow("不可見");
    expect(()=>emit("node","pub(in crate::sibling) struct Secret;")).toThrow("上層模組");
    expect(()=>emit("node","pub(in node) struct Secret;")).toThrow("可見性");
    expect(()=>emit("lib","pub(super) struct Secret;")).toThrow("可見性");
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("a projected group requires the same bindings, keeps aliases and rejects collisions",()=>{
  const tokens=rustTokens("pub enum Term<T: Context> { Ref(Node<T>), Sym(T::Name) }");
  const input=genericTuple(tokens,2,tokens.indexOf("{"))!;
  function group(names:string,missing=""){
    const source="use crate::{"+names+"};";
    const d:Directives={uses:[],modules:[]};
    readDirective(rustTokens(source),0,d);
    return namedFields(input,{uses:d.uses,source},u=>u.local!==missing);
  }
  const valid=group("Cell as Node, Context")!;
  expect(valid.code).toContain("import type { Cell as Node, Context }");
  expect(valid.code).toContain("Ref: Node<T>");
  expect(valid.source).toStartWith("use crate::{Cell as Node, Context};");
  expect(valid.aliases).toEqual(["export type { Node as Cell };"]);
  expect(group("Node, Context","Node")).toBeUndefined();
  for(const names of ["Node, Context, Extra","Node, *","Node, Node","Context as Node, Context","self as Node, Context"])
    expect(group(names)).toBeUndefined();
});

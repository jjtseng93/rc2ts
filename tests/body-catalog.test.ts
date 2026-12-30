import {expect,test} from "bun:test";
import {mkdirSync,mkdtempSync,realpathSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {BodyCatalog,type CatalogReceiver} from "../src/body-catalog";
import {bodyDeclarations} from "../src/body-declarations";
import {parseBodyArgument,parseBodyType,renderBodyType,type BodyType} from "../src/body-type";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";

const read=(s:string)=>parseBodyType(rustTokens(s));
const display=(t:BodyType)=>renderBodyType(t);
const arg=(s:string)=>parseBodyArgument(rustTokens(s));
function fixture(check:(catalog:BodyCatalog,get:(s:string)=>CatalogReceiver)=>void){
  const temp=mkdtempSync(join(tmpdir(),"rc2ts-catalog-"));
  try{
    const root=join(temp,"compiler"),src=join(root,"example","src");
    mkdirSync(src,{recursive:true});
    writeFileSync(join(root,"example","Cargo.toml"),'[package]\nname="example"\nversion="0.1.0"\nedition="2024"\n');
    const write=(name:string,s:string)=>writeFileSync(join(src,name+".rs"),s);
    write("lib","pub mod model; pub mod other; mod methods; pub mod consumer;");
    write("model",`
      pub struct Wrapper<'a,T> { pub value: &'a T, hidden: bool }
      pub type Alias<'a,T> = Wrapper<'a,T>;
      pub struct Pair<A,B>(pub A, pub B);
      pub struct Array<T,const N:usize> { pub items:[T;N] }
      macro_rules! make_record { ($n:ident)=>{pub struct $n(pub u32); impl $n { pub fn item(&self)->u32 { self.0 } }}; }
      make_record!(Scale);
      unsafe extern "C" { pub type Opaque; pub fn ptr() -> *const Opaque; }
      pub enum Event<T> { Empty, With(T), Named { key: T } }
      pub struct Container<T=Event<u32>> { pub inner: T }
      pub trait Read<T> {
        type Output;
        fn read(&self) -> Self::Output;
        fn identity(&self, x: T) -> T { x }
      }
      pub fn convert<'a,T>(w: Wrapper<'a,T>) -> &'a T { w.value }
    `);
    write("other",`
      pub struct Wrapper<'a,T> { pub value: &'a T }
      impl<'a,T> Wrapper<'a,T> { pub fn inspect(&self) -> i32 { 2 } }
    `);
    write("methods",`
      use crate::model::{Wrapper as W, Read, Pair, Array};
      pub struct Local(pub u32);
      impl<'r,A> W<'r,A> {
        pub fn inspect(&'r self, input: A) -> (&'r A, Local) { (self.value, Local(2)) }
        pub fn build<U>(&self, value: U) -> (Self, U) { todo!() }
        pub fn unsupported(&self) { let _ = async move { 2 }; }
        fn secret(&self) -> bool { false }
      }
      impl<'life,B> W<'life,B> {
        pub fn second(&mut self) -> &'life B { self.value }
        pub fn alias(value: &'life B) -> Self { todo!() }
      }
      impl<'r,T> Read<T> for W<'r,T> {
        type Output = &'r T;
        fn read(&self) -> Self::Output { self.value }
      }
      impl<T> Pair<T,T> { pub fn equal_types(&self) -> bool { true } }
      impl Pair<u32,u8> { pub fn selected(&self) -> bool { true } }
      impl Pair<u8,u32> { pub fn selected(&self) -> u32 { 0 } }
      impl<U,const M:usize> Array<U,M> { pub fn slice(&self) -> &[U;M] { &self.items } }
    `);
    write("consumer",`
      use crate::model::{Wrapper, Pair, Event, Alias, Read, convert, Container, Array, Scale, Opaque, ptr};
      use crate::other::Wrapper as Other;
      pub struct Local(pub bool);
    `);
    const index=moduleIndex(root,join(temp,"out"),hostCfg("arm64","linux"));
    const f=join(src,"consumer.rs"),scope=index.resolver(f,index.target(f),()=>undefined,true).recordIndex!().scope;
    const catalog=new BodyCatalog(scope);
    check(catalog,s=>{
      const r=catalog.resolve(read(s));
      if(!r)throw Error("unresolved receiver "+s);
      return r;
    });
  }finally{rmSync(temp,{recursive:true,force:true});}
}
test("read just the selected method signature, retaining the implementation row",()=>{
  const row=rustTokens("impl Boxed { fn good(&self)->u8 { 3 } fn unsupported(&self){ let _ = async move { 2 }; } }");
  expect(()=>bodyDeclarations(row)).toThrow(SyntaxError);
  const [item]=bodyDeclarations(row,{signaturesOnly:true,member:d=>d.row[d.start+1]==="good"});
  if(item.kind!=="impl")throw Error("expected impl");
  expect(item.items).toHaveLength(1);
  expect(item.items[0]).toMatchObject({kind:"fn",name:"good",result:{kind:"path"}});
  expect(item.row).toEqual(row);
  expect(item.items[0].row.at(-1)).toBe("}");
});
test("resolve aliases, enum payloads, default arguments and field visibility",()=>{
  fixture((c,get)=>{
    const w=get("Wrapper<'q, bool>"),alias=get("Alias<'q, bool>");
    expect(w.binding.owner.id).toBe("example::model");
    expect(display(c.field(w,"value")!.type)).toBe("Ref<$q, boolean>");
    expect(display(c.field(alias,"value")!.type)).toBe("Ref<$q, boolean>");
    expect(c.field(w,"hidden")).toBeUndefined();
    expect(c.field(w,"hidden",w.binding.owner)?.type).toMatchObject({kind:"path",path:{segments:["bool"]}});
    expect(display(c.field(get("Pair<u32, u64>"),"1")!.type)).toBe("bigint");
    const e=get("Event<u8>").definition;
    if(e.kind!=="enum")throw Error("enum expected");
    expect(e.cases.map(k=>k.form)).toEqual(["unit","tuple","struct"]);
    expect(display(c.field(get("Container"),"inner")!.type)).toBe("Event<number>");
    expect(c.function(c.scope.find(["convert"])!).args).toHaveLength(1);
    expect(c.function(c.scope.find(["convert"])!).body).toBeUndefined();
    expect(c.function(c.scope.find(["ptr"])!).result).toMatchObject({kind:"pointer",target:{kind:"path",path:{segments:["Opaque"]}}});
    expect(get("Opaque").definition).toMatchObject({kind:"type",name:"Opaque",target:undefined});
    expect(display(c.field(get("Array<u8,4>"),"items")!.type)).toBe("FixedArray<number, 4>");
    expect(display(c.method(get("Array<u8,4>"),"slice")!.signature.result!)).toBe("Ref<FixedArray<number, 4>>");
    expect(display(c.method(get("Scale"),"item")!.signature.result!)).toBe("number");
    expect(c.resolve(read("Missing"))).toBeUndefined();
    expect(()=>get("Pair<u8>")).toThrow(SyntaxError);
    expect(()=>get("Pair<'x,u8>")).toThrow(SyntaxError);
    expect(()=>get("Event<u8, u16>")).toThrow(SyntaxError);
  });
});
test("cross-module method ownership and each substituted argument's scope",()=>{
  fixture((c,get)=>{
    const w=get("Wrapper<'scope, Local>");
    const m=c.method(w,"inspect")!;
    expect(m.owner.id).toBe("example::methods");
    expect(m.signature.receiver).toMatchObject({kind:"shared",lifetime:"scope"});
    expect(m.signature.args[0].type).toMatchObject({kind:"path",path:{segments:["Local"]}});
    expect(m.signature.body).toBeUndefined();
    const ret=m.signature.result!;
    if(ret.kind!=="tuple"||ret.items[0].kind!=="reference")throw Error("tuple expected");
    expect(c.scopeOf(ret.items[0].target).id).toBe("example::consumer");
    expect(c.scopeOf(ret.items[1]).id).toBe("example::methods");
    expect(c.resolve(ret.items[0].target)?.binding.owner.id).toBe("example::consumer");
    expect(c.resolve(ret.items[1])?.binding.owner.id).toBe("example::methods");
    expect(display(c.method(get("Other<'q,bool>"),"inspect")!.signature.result!)).toBe("number");
    expect(c.method(w,"secret")).toBeUndefined();
    expect(c.method(w,"missing")).toBeUndefined();
    expect(c.method(w,"alias",{static:false})).toBeUndefined();
    expect(display(c.method(w,"alias",{static:true})!.signature.result!)).toBe("Wrapper<$scope, Local>");
    expect(display(c.method(w,"second")!.signature.result!)).toBe("Ref<$scope, Local>");
    expect(c.method(get("&Wrapper<'scope, Local>"),"second")).toBeUndefined();
    const build=c.method(w,"build",{args:[arg("bool")]})!.signature;
    expect(build.params).toHaveLength(0);
    expect(display(build.result!)).toBe("[Wrapper<$scope, Local>, boolean]");
    expect(c.method(w,"build")!.signature.params.map(p=>p.name)).toEqual(["U"]);
    expect(()=>c.method(w,"build",{args:[arg("bool"),arg("u16")]})).toThrow(SyntaxError);
  });
});
test("method selection uses complete receiver and trait identities",()=>{
  fixture((c,get)=>{
    expect(c.method(get("Pair<u32,u8>"),"equal_types")).toBeUndefined();
    expect(c.method(get("Pair<Missing,Missing>"),"equal_types")).toBeUndefined();
    expect(c.method(get("Pair<u32,u32>"),"equal_types")?.signature.name).toBe("equal_types");
    expect(display(c.method(get("Pair<u32,u8>"),"selected")!.signature.result!)).toBe("boolean");
    expect(display(c.method(get("Pair<u8,u32>"),"selected")!.signature.result!)).toBe("number");
    expect(c.method(get("Pair<u8,u8>"),"selected")).toBeUndefined();
    const trait=c.scope.find(["Read"])!,receiver=get("Wrapper<'x,bool>");
    expect(c.method(receiver,"read")).toBeUndefined();
    expect(c.method(receiver,"read",{trait,traitArgs:[arg("u32")]})).toBeUndefined();
    const read=c.method(receiver,"read",{trait,traitArgs:[arg("bool")]})!;
    expect(read.owner.id).toBe("example::methods");
    expect(read.signature.name).toBe("read");
    expect(display(read.signature.result!)).toBe("Ref<$x, boolean>");
    const d=c.method(receiver,"identity",{trait})!;
    expect(d.signatureOwner.id).toBe("example::model");
    expect(display(d.signature.result!)).toBe("boolean");
  });
});
test("compiler signatures keep each source module, including generated queries",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-catalog-compiler-"));
  try{
    const root=realpathSync(resolve(import.meta.dir,"../compiler"));
    const file=join(root,"rustc_mir_transform/src/function_item_references.rs");
    for(const arch of ["arm64","x64"] as const){
      const index=moduleIndex(root,join(dir,arch),hostCfg(arch,"linux"),new Map(),undefined,
        [],undefined,undefined,new Map([["CFG_RELEASE","test"]]));
      const scope=index.resolver(file,index.target(file),()=>undefined,true).recordIndex!().scope;
      const c=new BodyCatalog(scope);
      const tx=c.resolve(read("TyCtxt<'q>"))!,span=c.resolve(read("Span"))!;
      expect(tx.binding.owner.id).toBe("rustc_middle::ty::context");
      const poly=c.method(tx,"const_eval_poly")!;
      expect(poly.owner.id).toBe("rustc_middle::mir::interpret::queries");
      expect(display(poly.signature.result!)).toBe("EvalToConstValueResult<$q>");
      const query=c.method(tx,"type_of")!;
      expect(query.owner.id).toBe("rustc_middle::queries");
      expect(display(query.signature.args[0].type)).toBe("Impl<crate.query.IntoQueryKey<DefId>>");
      expect(display(query.signature.result!)).toBe("ty.EarlyBinder<$q, Ty<$q>>");
      expect(c.method(span,"is_dummy")?.owner.id).toBe("rustc_span::span_encoding");
      expect(c.method(span,"shrink_to_lo")?.owner.id).toBe("rustc_span");
      const ty=c.method(c.resolve(read("Body<'q>"))!,"return_ty")!.signature.result!;
      expect(display(ty)).toBe("Ty<$q>");
      const kind=c.method(c.resolve(ty)!,"kind")!;
      expect(kind.owner.id).toBe("rustc_middle::ty::sty");
      expect(display(kind.signature.result!)).toBe("TyKind<$q>");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

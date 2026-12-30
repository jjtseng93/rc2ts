import {expect,test} from "bun:test";
import {mkdirSync,mkdtempSync,realpathSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import type {Term,Variables} from "../src/body-values";
import {BodyInference} from "../src/body-inference";
import {parseBodyType,renderBodyType} from "../src/body-type";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";

const read=(s:string)=>parseBodyType(rustTokens(s));
const ty=(name:string,...args:Term[]):Term=>({name,args});
const variable=(name:string):Term=>({...ty(name),parameter:true});
const life=(name:string):Term=>({...variable("$"+name),region:true});
function fixture(check:(i:BodyInference,get:(s:string)=>Term)=>void){
  const temp=mkdtempSync(join(tmpdir(),"rc2ts-inference-"));
  try{
    const root=join(temp,"compiler"),src=join(root,"example","src");
    mkdirSync(src,{recursive:true});
    writeFileSync(join(root,"example","Cargo.toml"),'[package]\nname="example"\nversion="0.1.0"\nedition="2024"\n');
    const write=(name:string,s:string)=>writeFileSync(join(src,name+".rs"),s);
    write("lib","pub mod model; pub mod methods; pub mod consumer;");
    write("model",`
      pub struct Wrapper<'a,T> { pub value: &'a T, hidden: bool }
      pub type Alias<'a,T> = Wrapper<'a,T>;
      pub struct Pair<A,B>(pub A, pub B);
      pub struct Array<T,const N:usize> { pub items:[T;N] }
      pub enum Event<T> { Empty, With(T), Named { key: T } }
      pub struct Container<T=Event<u32>> { pub inner: T }
      pub struct Mirror<A,B=A>(pub A,pub B);
      pub struct Recursive<A=Recursive> { pub value:A }
      pub union Bits { pub low:u8, pub high:u32 }
      pub type Raw = Bits;
      unsafe extern "C" { pub type Opaque; pub fn zero() -> u32; }
      pub unsafe fn unchecked() -> u8 { 0 }
      pub async fn future() -> u8 { 0 }
      pub trait Echo<T=Self>: Sized { fn echo(&self, x:T)->T { x } }
      pub trait Reborrow<'a,T> { fn relay(&self, v:&'a T)->&'a T { v } }
      #[derive(Copy, Clone)] pub struct Flag(pub bool);
      pub trait Read<T> {
        type Output;
        fn read(&self) -> Self::Output;
        fn identity(&self, x:T) -> T { x }
      }
      pub fn convert<'x,T,U>(w:Wrapper<'x,T>, f:fn(T)->U) -> Wrapper<'x,U> { todo!() }
      pub trait Key<K> { fn key(self) -> K; }
      impl<T> Key<T> for T { fn key(self)->T { self } }
      pub trait Limited<K> { fn key(self)->K; }
      impl<T: Copy> Limited<T> for T { fn key(self)->T { self } }
      pub trait Different<K> { fn key(self)->K; }
      impl<T> Different<T> for T { fn key(self)->T { panic!() } }
      pub trait Several<K,U> { fn key(self)->K; }
      pub fn accepted(x:impl Key<u32>)->u32 { x.key() }
      pub fn bounded(x:impl Key<u32>+Copy)->u32 { x.key() }
      pub fn limited(x:impl Limited<u32>)->u32 { x.key() }
      pub fn other(x:impl Different<u32>)->u32 { x.key() }
      pub fn several(x:impl Several<u32,u8>)->u32 { x.key() }
      pub fn unbound<T>(x:impl Key<T>)->T { x.key() }
      pub fn produce()->impl Key<u32> { 1u32 }
      fn private() -> u8 { 0 }
    `);
    write("methods",`
      use crate::model::{Wrapper as W, Read, Pair, Array, Flag, Container, Mirror, Echo, Reborrow};
      pub struct Local(pub u32);
      impl<'r,A> W<'r,A> {
        pub fn inspect(&'r self, input: A) -> (&'r A, Local) { (self.value, Local(2)) }
        pub fn build<U>(&self, value: U) -> (A, U, Self) { todo!() }
        pub fn split<'q>(&'q self) -> (&'r A, &'q A) { todo!() }
        pub fn typed(self: &Self) -> &'r A { self.value }
        pub fn consume(self) -> &'r A { self.value }
        pub fn change(&mut self) -> &mut Self { self }
        pub fn make(value: &'r A) -> Self { todo!() }
        fn hidden(&self) -> bool { false }
      }
      impl<'r,T> Read<T> for W<'r,T> {
        type Output = &'r T;
        fn read(&self) -> Self::Output { self.value }
      }
      impl<T> Pair<T,T> { pub fn one(&self) -> &T { &self.0 } }
      impl Pair<crate::consumer::Local,crate::consumer::Local> { pub fn concrete(&self)->bool { true } }
      impl Container { pub fn is_default(&self)->bool { true } }
      impl<T> Mirror<T> { pub fn mirrored(&self)->&T { &self.1 } }
      impl Echo for Flag {}
      impl<'x,T> Reborrow<'x,T> for W<'x,T> {}
      impl Pair<u32,u8> { pub fn select(&self) -> bool { true } }
      impl Pair<u8,u32> { pub fn select(&self) -> u32 { 0 } }
      impl<T,const M:usize> Array<T,M> { pub fn slice(&self) -> &[T;M] { &self.items } }
      impl Flag { pub fn test(self) -> bool { self.0 } }
    `);
    write("consumer",`
      use crate::model::{Wrapper as Boxed,Pair,Array,Read,Alias,Event,Container,convert,Flag,Mirror};
      pub struct Local(pub bool);
    `);
    const index=moduleIndex(root,join(temp,"out"),hostCfg("arm64","linux"));
    const f=join(src,"consumer.rs"),scope=index.resolver(f,index.target(f),()=>undefined,true).recordIndex!().scope;
    const i=new BodyInference(scope,b=>b.name==="Local"&&b.owner!==scope?"ImportedLocal":b.name);
    const vars:Variables=new Map([["$q",life("q")],["U",variable("U")]]);
    check(i,s=>i.resolve(read(s),vars));
  }finally{rmSync(temp,{recursive:true,force:true});}
}
test("arguments keep their lexical scope across an alias and a sibling impl",()=>{
  fixture((i,get)=>{
    const w=get("Boxed<'q,Local>"),alias=get("Alias<'q,Local>");
    expect(w.binding?.owner.id).toBe("example::model");
    const f=i.field(w,"value")!;
    expect(f.type).toMatchObject({name:"Local",borrow:"shared",lifetime:{name:"$q"}});
    expect(f.type.binding?.owner.id).toBe("example::consumer");
    expect(i.field(alias,"value")!.type.binding?.owner).toBe(f.type.binding!.owner);
    expect(i.field(alias,"value")!.type.binding?.name).toBe(f.type.binding!.name);
    expect(i.field(w,"hidden")).toBeUndefined();
    expect(i.field(w,"hidden",undefined,w.binding!.owner)?.type.name).toBe("bool");
    expect(i.method(w,"hidden")).toBeUndefined();
    const m=i.method(w,"inspect")!;
    expect(m.owner.id).toBe("example::methods");
    expect(m.args[0].binding).toBe(w.args[1].binding);
    expect(m.result.args[0].binding?.owner.id).toBe("example::consumer");
    expect(m.result.args[1].name).toBe("ImportedLocal");
    expect(m.result.args[1].binding?.owner.id).toBe("example::methods");
    expect(i.field(m.result.args[1],"0")!.type.name).toBe("u32");
    expect(i.field(m.result.args[0],"0")!.type.name).toBe("bool");
    expect(i.field(get("Container"),"inner")!.type.name).toBe("Event");
    expect(i.method(w,"make",{static:false})).toBeUndefined();
    expect(i.method(w,"make",{static:true})!.result.binding?.owner.id).toBe("example::model");
    expect(()=>i.function(w.binding!.owner.find(["private"])!)).toThrow(SyntaxError);
  });
});
test("method and function binders, explicit generic arguments and const slots",()=>{
  fixture((i,get)=>{
    const w=get("Boxed<'q,U>"),build=i.method(w,"build")!;
    expect(build.fn.params.map(p=>p.name)).toEqual(["U_"]);
    expect(build.result.args.map(a=>a.name)).toEqual(["U","U_","Wrapper"]);
    expect(build.result.args[2].args[1].name).toBe("U");
    expect(i.method(w,"build",{args:[ty("bool")]})!.result.args.map(a=>a.name)).toEqual(["U","bool","Wrapper"]);
    const split=i.method(w,"split")!;
    expect(split.fn.params.map(p=>p.name)).toEqual(["q_"]);
    expect(split.result.args[0]).toMatchObject({name:"U",lifetime:{name:"$q"}});
    expect(split.result.args[1]).toMatchObject({name:"U",lifetime:{name:"$q_"}});
    const generic=i.generic(get("Boxed<'q,bool>"));
    expect(i.field(generic,"value")!.type).toMatchObject({name:"T",parameter:true,lifetime:{name:"$a"}});
    const convert=i.scope.find(["convert"])!;
    const sig=i.function(convert,[life("q"),ty("bool"),ty("u64")]);
    expect(sig.fn.params).toHaveLength(0);
    expect(sig.args[1]).toMatchObject({name:"fn",args:[{name:"bool"},{name:"u64"}]});
    expect(sig.result.args.map(a=>a.name)).toEqual(["$q","u64"]);
    expect(i.function(convert,[ty("bool")]).fn.params.map(p=>p.name)).toEqual(["x","U"]);
    expect(()=>i.function(convert,[ty("bool"),ty("u32"),ty("u16")])).toThrow(SyntaxError);
    const a=get("Array<u16,4>");
    expect(i.field(a,"items")!.type).toMatchObject({name:"array",length:4,args:[{name:"u16"}]});
    expect(i.method(a,"slice")!.result).toMatchObject({name:"array",length:4,borrow:"shared"});
    expect(()=>get("Array<u16,bool>")).toThrow(SyntaxError);
  });
});
test("ownership, explicit receivers, enum payloads and trait method owners",()=>{
  fixture((i,get)=>{
    const w=get("Boxed<'q,bool>"),ref=get("&Boxed<'q,bool>");
    expect(i.method(w,"consume")!.fn.receiver?.kind).toBe("owned");
    expect(()=>i.method(ref,"consume")).toThrow("E0507");
    expect(i.method(get("&Flag"),"test")!.result.name).toBe("bool");
    expect(i.method(ref,"typed")!.fn.receiver?.kind).toBe("shared");
    expect(i.method(ref,"change")).toBeUndefined();
    expect(()=>i.method(w,"change",{mutable:false})).toThrow("E0596");
    expect(i.method(w,"change",{mutable:true})!.result.borrow).toBe("mut");
    const trait=i.scope.find(["Read"])!;
    expect(i.method(w,"identity",{trait})!.signatureOwner.id).toBe("example::model");
    expect(i.method(w,"identity",{trait})!.result.name).toBe("bool");
    expect(i.method(w,"read",{trait})!.result).toMatchObject({borrow:"shared",name:"bool",lifetime:{name:"$q"}});
    expect(i.method(w,"read",{trait,traitArgs:[ty("u32")]})).toBeUndefined();
    expect(i.method(get("Pair<u32,u8>"),"select")!.result.name).toBe("bool");
    expect(i.method(get("Pair<u8,u32>"),"select")!.result.name).toBe("u32");
    expect(i.method(get("Pair<u8,u32>"),"one")).toBeUndefined();
    const e=get("Event<Local>");
    if(e.def?.kind!=="enum")throw Error("expected enum");
    expect(i.field(e,"0",e.def.cases[1].fields)!.type.binding?.owner.id).toBe("example::consumer");
    expect(i.field(e,"key",e.def.cases[2].fields)!.type.name).toBe("Local");
    expect(()=>i.field(e,"key",[])).toThrow(SyntaxError);
    expect(()=>get("dyn Read<bool>")).toThrow(SyntaxError);
    expect(()=>get("impl Read<bool>")).toThrow(SyntaxError);
    expect(get("&&u32")).toMatchObject({borrow:"shared",pointee:{name:"u32",borrow:"shared"}});
    expect(()=>get("&mut &u32")).toThrow(SyntaxError);
    expect(()=>i.method(get("&&Boxed<'q,bool>"),"consume")).toThrow("E0507");
  });
});
test("only a proven upstream argument can use a concrete identity conversion",()=>{
  fixture(i=>{
    const binding=(name:string)=>i.scope.find(["crate","model",name])!;
    const f=i.function(binding("accepted"));
    expect(f.args[0]).toEqual(ty("u32"));
    expect(f.fn.args[0].type.kind).toBe("impl");
    expect(renderBodyType(f.fn.args[0].type)).toBe("Impl<Key<number>>");
    for(const name of ["bounded","limited","other","unbound","several","produce"])
      expect(()=>i.function(binding(name))).toThrow(SyntaxError);
    const local=new BodyInference(binding("accepted").owner);
    expect(()=>local.function(binding("accepted"))).toThrow(SyntaxError);
    expect(()=>i.resolve(read("impl crate::model::Key<u32>"),new Map())).toThrow(SyntaxError);
  });
});
test("a caller's type parameter cannot stand for a homonymous specialization",()=>{
  fixture((i,get)=>{
    const slot=variable("Local");
    const shadow=i.resolve(read("Pair<Local,Local>"),new Map([["Local",slot]]));
    expect(i.method(shadow,"concrete")).toBeUndefined();
    expect(i.method(shadow,"one")!.result).toMatchObject({name:"Local",parameter:true,borrow:"shared"});
    expect(i.method(get("Pair<Local,Local>"),"concrete")!.result.name).toBe("bool");
    expect(i.method(get("Pair<U,U>"),"one")!.result).toMatchObject({name:"U",parameter:true,borrow:"shared"});
    expect(i.method(get("Pair<U,u8>"),"one")).toBeUndefined();
  });
});
test("an omitted argument in an impl means its declared default",()=>{
  fixture((i,get)=>{
    expect(i.method(get("Container"),"is_default")!.result.name).toBe("bool");
    expect(i.method(get("Container<Event<u32>>"),"is_default")!.result.name).toBe("bool");
    expect(i.method(get("Container<Event<u8>>"),"is_default")).toBeUndefined();
    expect(i.method(get("Mirror<u8>"),"mirrored")!.result.name).toBe("u8");
    expect(i.method(get("Mirror<u8,u16>"),"mirrored")).toBeUndefined();
    const echo=i.scope.find(["crate","model","Echo"])!;
    expect(i.method(get("Flag"),"echo",{trait:echo})!.result.name).toBe("Flag");
    const relay=i.scope.find(["crate","model","Reborrow"])!;
    expect(i.method(get("Boxed<'q,u8>"),"relay",{trait:relay})!.result)
      .toMatchObject({name:"u8",borrow:"shared",lifetime:{name:"$q"}});
    expect(()=>get("crate::model::Recursive")).toThrow("recursive generic default");
  });
});
test("foreign declarations and unsafe projections need an explicit calling context",()=>{
  fixture((i,get)=>{
    const opaque=get("crate::model::Opaque");
    expect(i.field(opaque,"field")).toBeUndefined();
    const bits=get("crate::model::Bits");
    expect(()=>i.field(bits,"low")).toThrow("unsafe union field access");
    expect(()=>i.field(get("crate::model::Raw"),"high")).toThrow("unsafe union field access");
    for(const name of ["zero","unchecked","future"]){
      const binding=i.scope.find(["crate","model",name])!;
      expect(i.catalog.function(binding).name).toBe(name);
      expect(()=>i.function(binding)).toThrow(SyntaxError);
    }
  });
});
test("compiler type identities and query arguments on both host configurations",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-inference-compiler-"));
  try{
    const root=realpathSync(resolve(import.meta.dir,"../compiler"));
    const file=join(root,"rustc_mir_transform/src/function_item_references.rs");
    for(const arch of ["arm64","x64"] as const){
      const index=moduleIndex(root,join(dir,arch),hostCfg(arch,"linux"),new Map(),undefined,[],
        undefined,undefined,new Map([["CFG_RELEASE","test"]]));
      const scope=index.resolver(file,index.target(file),()=>undefined,true).recordIndex!().scope;
      const i=new BodyInference(scope),vars:Variables=new Map([["$q",life("q")]]);
      const tx=i.resolve(read("TyCtxt<'q>"),vars);
      const query=i.method(tx,"type_of")!;
      expect(query.owner.id).toBe("rustc_middle::queries");
      expect(query.fn.args[0].type.kind).toBe("impl");
      expect(query.args[0].binding?.owner.id).toBe("rustc_span::def_id");
      expect(query.args[0].name).toBe("DefId");
      expect(query.result.name).toBe("EarlyBinder");
      expect(query.result.args[1].args[0].name).toBe("$q");
      const body=i.resolve(read("Body<'q>"),vars),ty=i.method(body,"return_ty")!.result;
      expect(ty.binding?.owner.id).toBe("rustc_middle::ty");
      const kind=i.method(ty,"kind")!;
      expect(kind.owner.id).toBe("rustc_middle::ty::sty");
      expect(kind.result.name).toBe("TyKind");
      expect(kind.result.args[0].name).toBe("$q");
      const span=i.resolve(read("Span"),vars);
      expect(i.method(span,"lo")?.result.name).toBe("BytePos");
      expect(i.method(span,"shrink_to_lo")?.owner.id).toBe("rustc_span");
      expect(i.method(span,"is_dummy")?.owner.id).toBe("rustc_span::span_encoding");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

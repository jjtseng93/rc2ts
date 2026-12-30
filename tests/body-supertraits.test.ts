import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";

const model=`pub trait Source<T> {
    type Value;
    fn read(&self, key:T)->Self::Value;
}
pub trait Left<T>: Source<T> {}
pub trait Right<U>: Source<U> {}
pub trait Reader<K>: Left<K> + Right<K> {}
pub trait Other<T> { type Value; }
pub trait Signed: Left<bool> + Source<bool,Value=i32> {}`;
const input=`use crate::model::{Reader as Lookup,Signed};
pub fn read<B:Lookup<i32>>(cx:&B,key:i32)->B::Value {cx.read(key)}
pub fn again<T:Lookup<i32>>(cx:&T,key:i32)-><T>::Value {read(cx,key)}
pub fn sign<T:Signed>(cx:&T)->i32 {cx.read(true)}`;

function render(base:string,file:string,out:string,arch:string,source:string){
  const index=moduleIndex(base,out,hostCfg(arch,"linux")),target=index.target(file);
  const r=index.resolver(file,target,()=>undefined,true);
  const ts=bodyModule(rustTokens(source,true),r.recordIndex!(),r);
  return {index,target,ts};
}

async function execute(dir:string,base:string,file:string,arch:string,source:string,caller:string,expected:string){
  const out=join(dir,"out",arch),{index,target,ts}=render(base,file,out,arch,source);
  await Bun.write(target,ts);
  await index.writePaths(new Map([[file,ts]]));
  const config=join(out,"tsconfig.json"),main=join(out,"main.ts");
  await Bun.write(main,caller);
  const audit=auditProbe(dir,target,config);
  expect(audit.causes,audit.log).toBe(0);
  const {causes,log,probe}=buildProbe(dir,main,config);
  expect(causes,log).toBe(0);
  for(const cmd of [[process.execPath,main],[probe]]){
    const result=Bun.spawnSync(cmd,{cwd:out});
    expect(result.exitCode,result.stderr.toString()).toBe(0);
    expect(result.stdout.toString()).toBe(expected);
  }
  return ts;
}

test("explicit associated equality is preserved across generic calls and checked at each use",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-equality-"));
  try{
    const base=join(dir,"sample"),file=join(base,"src/input.rs");
    await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"');
    await Bun.write(join(base,"src/lib.rs"),"pub mod input; pub mod model;");
    await Bun.write(join(base,"src/model.rs"),model);
    const source=`use crate::model::Reader;
pub fn get<D:Reader<i32,Value=I>,I>(cx:&D, key:i32, _input:I)->I {cx.read(key)}
pub fn wrap<C,I>(cx:&C,x:I)->I where C:Reader<i32,Value=I>{get(cx,3,x)}
pub fn flag<D:Reader<i32,Value=bool>>(cx:&D)->D::Value {cx.read(1)}`;
    await Bun.write(file,source);
    for(const arch of ["arm64","x64"]){
      const ts=await execute(dir,base,file,arch,source,`import {get,wrap,flag} from "./src/input";
class Text {
    declare readonly Value:string;
    read(n:number){return "資料"+n;}
}
class Bit {
    declare readonly Value:boolean;
    read(n:number){return n===1;}
}
const db=new Text();
const a:string=get(db,7,db.read(0)),b:string=wrap<Text,string>(db,"x"),c:boolean=flag(new Bit());
console.log(a,b,c);`,"資料7 資料3 true\n");
      expect(ts).toContain("D extends Reader<i32> & { readonly Value: I }");
    }
    for(const wrong of [
      source.replace("C:Reader<i32,Value=I>","C:Reader<i32,Value=bool>"),
      source.replace("C:Reader<i32,Value=I>","C:Reader<i32>"),
      source.replace("Value=I","Missing=I"),
      source.replace("Value=I","Value=I,Value=I"),
      source.replace("Value=I","Value<bool>=I"),
      source.replace("D::Value","i32"),
    ])expect(()=>render(base,file,join(dir,"bad"),"arm64",wrong),wrong).toThrow(SyntaxError);
  }finally{rmSync(dir,{force:true,recursive:true});}
},120000);

test("diamond inheritance substitutes declared supertrait arguments and associated bindings",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-inherit-"));
  try{
    const base=join(dir,"sample"),file=join(base,"src/input.rs");
    await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"');
    await Bun.write(join(base,"src/lib.rs"),"pub mod input; pub mod model;");
    await Bun.write(file,input);
    const configure=(source:string)=>Bun.write(join(base,"src/model.rs"),source);
    await configure(model);
    for(const arch of ["arm64","x64"]){
      const ts=await execute(dir,base,file,arch,input,`import {read,again,sign} from "./src/input";
class Text {
    declare readonly Value:string;
    read(n:number){return "🦀"+n;}
}
class Num { read(bit:boolean){return bit?-1:0;} }
const data=new Text();
const a:string=read(data,7),b:string=again(data,9),c:number=sign(new Num());
console.log(a,b,c);`,"🦀7 🦀9 -1\n");
      expect(ts).toContain('B["Value"]');
      expect(ts).toContain('T["Value"]');
      expect(ts).toContain("cx.read(key)");
    }
    const run=(s=input)=>render(base,file,join(dir,"bad"),"arm64",s);
    for(const wrong of [
      input.replace("cx.read(key)","cx.read(true)"),
      input.replace("cx.read(true)","cx.read(1)"),
      input.replace("B::Value","B::Unknown"),
      input.replace("B::Value","<B as Lookup<i32>>::Value"),
      input.replace("cx.read(key)","cx.read()"),
      input.replace("<T>::Value","<T as crate::model::Source<bool>>::Value"),
    ])expect(()=>run(wrong),wrong).toThrow(SyntaxError);
    for(const wrong of [
      model.replace("Right<K>","Right<bool>"),
      model.replace("Right<K>","Other<K>"),
      model.replace("Left<bool> + Source<bool,Value=i32>","Source<bool,Value=bool> + Source<bool,Value=i32>"),
      model.replace("Right<K>","Reader<K>"),
      model.replace("type Value;","type Value<'a>;"),
      model.replace("read(&self","read(&mut self"),
      model.replace("Value=i32","Value=bool"),
    ]){
      await configure(wrong);
      expect(()=>run(),wrong).toThrow(SyntaxError);
    }
  }finally{rmSync(dir,{force:true,recursive:true});}
},120000);

test("BuilderMethods inherits one BackendTypes::Value and an ABI method in the indexed compiler",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-builder-"));
  try{
    const base=resolve(import.meta.dir,"../compiler"),file=join(base,"rustc_codegen_ssa/src/mir/locals.rs");
    const source=`use crate::traits::BuilderMethods;
pub fn pass<'a,'tcx,Bx:BuilderMethods<'a,'tcx>>(v:Bx::Value)->Bx::Value {v}
pub fn load<'a,'tcx,Bx:BuilderMethods<'a,'tcx>>(bx:&mut Bx,index:usize)->Bx::Value {
    bx.get_param(index)
}`;
    for(const arch of ["arm64","x64"]){
      const ts=await execute(dir,base,file,arch,source,`import {pass,load} from "./rustc_codegen_ssa/src/mir/locals";
class Builder {
    declare readonly Value:number;
    get_param(n:number){return n+2;}
}
const b=new Builder(),v:number=load(b,5);
console.log(pass<"a","tcx",Builder>(v));`,"7\n");
      expect(ts).toContain('Bx["Value"]');
      expect(ts).toContain("bx.get_param($index)");
    }
    for(const wrong of [source.replace("bx:&mut","bx:&"),source.replace("->Bx::Value {v}","->Bx::Type {v}"),
      source.replace("get_param(index)","get_param(false)")]){
      expect(()=>render(base,file,join(dir,"bad"),"arm64",wrong),wrong).toThrow(SyntaxError);
    }
  }finally{rmSync(dir,{force:true,recursive:true});}
},120000);

test("a qualified associated type must be declared directly by the named trait",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-qualified-"));
  try{
    const base=resolve(import.meta.dir,"../compiler"),file=join(base,"rustc_next_trait_solver/src/solve/search_graph.rs");
    const source=`use rustc_type_ir::Interner;
use crate::delegate::SolverDelegate;
pub fn context<D:SolverDelegate>(d:&D)-><D as SolverDelegate>::Interner {d.cx()}
pub fn active<D,I>(d:&D, _input:I)->bool where D: SolverDelegate<Interner=I>, I: Interner {
    d.cx().next_trait_solver_globally()
}`;
    for(const arch of ["arm64","x64"]){
      const ts=await execute(dir,base,file,arch,source,`import {context,active} from "./rustc_next_trait_solver/src/solve/search_graph";
class Db {
    declare readonly Interner:string;
    cx(){return "查詢🔍";}
}
class Solver {next_trait_solver_globally(){return true;}}
class Delegate {
    declare readonly Interner:Solver;
    cx(){return new Solver();}
}
const result:string=context(new Db());
console.log(result,active(new Delegate(),new Solver()));`,"查詢🔍 true\n");
      expect(ts).toContain('D["Interner"]');
      expect(ts).toContain("d.cx().next_trait_solver_globally()");
    }
    for(const wrong of [source.replace("as SolverDelegate","as SolverDelegate<bool>"),
      source.replace("as SolverDelegate","as Other"),source.replace("::Interner","::Infcx")]){
      expect(()=>render(base,file,join(dir,"bad"),"arm64",wrong),wrong).toThrow(SyntaxError);
    }
  }finally{rmSync(dir,{force:true,recursive:true});}
},120000);

test("constraints follow data, impl receivers, static methods and the actual argument of each field",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-data-bound-"));
  try{
    const base=join(dir,"sample"),file=join(base,"src/input.rs");
    await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"');
    await Bun.write(join(base,"src/lib.rs"),"pub mod input; pub mod model;");
    await Bun.write(join(base,"src/model.rs"),model);
    const src=`use crate::model::Reader;
pub struct Pair<B> where B: Reader<i32> { pub db:B, pub cached:B::Value }
impl<B:Reader<i32>> Pair<B> {
    pub fn new(db:B, cached:B::Value)->Self {Self {db,cached}}
    pub fn get(&self, key:i32)->B::Value {self.db.read(key)}
    pub fn owned(self)->B::Value {self.cached}
}
pub enum State<T:Reader<i32>> { Ready(T, T::Value), Pending }
#[derive(Clone,Default)]
pub struct Env<T:Reader<i32>> { pub db:T }
impl<T:Reader<i32>> AsRef<T> for Env<T> {
    fn as_ref(&self)->&T {&self.db}
}
pub fn extract<T:Reader<i32>>(p:Pair<T>)->T::Value {p.owned()}
pub fn direct<T:Reader<i32>>(p:Pair<T>)->T::Value {p.cached}`;
    await Bun.write(file,src);
    for(const arch of ["arm64","x64"]){
      const ts=await execute(dir,base,file,arch,src,`import {Pair,State,Env,extract,direct} from "./src/input";
class Lookup {
    declare readonly Value:string;
    read(key:number){return "查"+key;}
}
const db=new Lookup();
const item=Pair.new(db,"快取🦀");
const initial:State<Lookup>=State.Ready(db,"初");
const text:string=item.get(3);
const previous:string=extract(item);
const e=Env.default(()=>db);
const copy=e.clone(x=>x);
console.log(text,previous,initial.tag,direct(Pair.new(db,"📖")),copy.as_ref()===db);`,"查3 快取🦀 Ready 📖 true\n");
      expect(ts).toContain("class Pair<B extends Reader<i32>>");
      expect(ts).toContain("static new<B extends Reader<i32>>");
      expect(ts).toContain('cached: B["Value"]');
      expect(ts).toContain("type State<T extends Reader<i32>>");
      expect(ts).toContain("static default<T extends Reader<i32>>");
      expect(ts).not.toContain("Pair<T extends ");
    }
    for(const wrong of [
      src.replace("impl<B:Reader<i32>>","impl<B:Reader<bool>>"),
      src.replace("impl<B:Reader<i32>>","impl<B>"),
      src.replace("p:Pair<T>","p:Pair<bool>"),
      src.replace("direct<T:Reader<i32>>","direct<T:Reader<bool>>"),
      src.replace("direct<T:Reader<i32>>","direct<T>"),
      src.replace("cached:B::Value","cached:B::Missing"),
      src.replace("db.read(key)","db.read(true)"),
      src.replace("where B: Reader<i32>",""),
    ])expect(()=>render(base,file,join(dir,"bad"),"arm64",wrong),wrong).toThrow(SyntaxError);
  }finally{rmSync(dir,{force:true,recursive:true});}
},120000);

test("a trailing projected default uses the earlier receiver in both the declaration and impl",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-projected-default-"));
  try{
    const base=join(dir,"sample"),file=join(base,"src/input.rs");
    await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"');
    await Bun.write(join(base,"src/lib.rs"),"pub mod input; pub mod model;");
    await Bun.write(join(base,"src/model.rs"),model.replace("pub trait Left","pub trait Key {fn value(&self)->i32;} pub trait Left"));
    const source=`use crate::model::{Source,Reader,Key};
pub struct Cursor<D, I = <D as Source<i32>>::Value>
where D:Reader<i32,Value=I>, I:Key {
    current:D, saved:I,
}
impl<D,I> Cursor<D> where D:Reader<i32,Value=I>,I:Key {
    pub fn read(&self)->i32 {
        self.saved.value() + self.current.read(4).value()
    }
}
pub struct Count<T=i32>{pub n:T}
pub fn value(n:Count)->i32 {n.n}
pub fn read<D,I>(cursor:&Cursor<D>)->i32 where D:Reader<i32,Value=I>,I:Key {
    cursor.read()
}`;
    await Bun.write(file,source);
    for(const arch of ["arm64","x64"]){
      const ts=await execute(dir,base,file,arch,source,`import {Cursor,read,value} from "./src/input";
class NumberKey {
    constructor(readonly n:number){}
    value(){return this.n;}
}
class Db {
    declare readonly Value:NumberKey;
    read(key:number){return new NumberKey(key);}
}
const item:Cursor<Db>=new Cursor({current:new Db(),saved:new NumberKey(7)});
console.log(read<Db,NumberKey>(item),value({n:13}));`,"11 13\n");
      expect(ts).toContain('I extends Key = D["Value"]');
      expect(ts).toContain("Cursor<D, I>");
      expect(ts).toContain("Count<T = i32>");
    }
    for(const bad of [
      source.replace("as Source<i32>","as Source<bool>"),
      source.replace("as Source<i32>","as Reader<i32>"),
      source.replace("::Value>","::Missing>"),
      source.replace("<D as Source<i32>>::Value","I"),
      source.replace("T=i32","T=Count"),
      source.replace("T=i32","T=bool"),
      source.replace("D:Reader<i32,Value=I>,I:Key","D:Reader<i32,Value=bool>,I:Key"),
      source.replace("T=i32","T=i32,V"),
    ])expect(()=>render(base,file,join(dir,"bad"),"arm64",bad),bad).toThrow(SyntaxError);
  }finally{rmSync(dir,{force:true,recursive:true});}
},120000);

test("the visible trait of an associated receiver returns a value tied to the enclosing generic",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-nested-trait-"));
  const model=`pub struct Info<T> {pub owner:T}
pub trait Slot {type Key; fn identify(&self)->Self::Key;}
pub trait Data<T>:Slot<Key=Info<T>> {}
pub trait Database:Sized {
    type Handle:Data<Self>;
    fn handle(&self)->Self::Handle;
    fn text(&self)->&str;
}`;
  const input=`use crate::model::{Database,Slot as Inspect};
pub fn read<D:Database>(v:&D::Handle)->D {v.identify().owner}
pub fn current<D:Database>(db:&D)->D {db.handle().identify().owner}
pub fn out<D:Database>(db:&D)->D::Handle {db.handle()}
pub fn again<D:Database>(db:&D)->D {out(db).identify().owner}`;
  try{
    const base=join(dir,"sample"),file=join(base,"src/input.rs");
    await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"');
    await Bun.write(join(base,"src/lib.rs"),"pub mod input; pub mod model;");
    const install=async(s=input,m=model)=>{
      await Bun.write(file,s);await Bun.write(join(base,"src/model.rs"),m);
      return ()=>render(base,file,join(dir,"bad"),"arm64",s);
    };
    await install();
    for(const arch of ["arm64","x64"]){
      const ts=await execute(dir,base,file,arch,input,`import {read,current,again} from "./src/input";
class Handle {
    declare readonly Key:{owner:Db};
    constructor(readonly db:Db){}
    identify(){return {owner:this.db};}
}
class Db {
    name="🌲";
    declare readonly Handle:Handle;
    handle(){return new Handle(this);}
}
const db=new Db();
const a:Db=read<Db>(db.handle()),b:Db=current(db),c:Db=again(db);
console.log(a.name,b===db,c===db);`,"🌲 true true\n");
      expect(ts).toContain("D extends Database<D>");
      expect(ts).toContain("Slot as Inspect");
      expect(ts).toContain("db.handle().identify().owner");
    }
    expect((await install(input.replace("Slot as Inspect","Slot as _")))().ts).toContain("identify()");
    for(const s of [
      input.replace(",Slot as Inspect",""),
      input.replace("Slot as Inspect","Data"),
      input.replace("v.identify()","v.identify(3)"),
      input.replace("v.identify()","v.missing()"),
      input.replace("->D {v","->i32 {v"),
    ])expect(await install(s),s).toThrow(SyntaxError);
    for(const m of [
      model.replace("Data<Self>","Data<i32>"),
      model.replace("Slot<Key=Info<T>>","Slot"),
      model.replace("fn identify(&self)","fn identify(&mut self)"),
      model.replace("pub owner:T","owner:T"),
      model.replace("Data<Self>","Data<Self> + Slot<Key=Info<bool>>"),
    ])expect(await install(input,m),m).toThrow(SyntaxError);
  }finally{rmSync(dir,{force:true,recursive:true});}
},120000);

test("real interner projections resolve ParamLike and IntoKind through the indexed inherent glob",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-projected-inherent-"));
  try{
    const base=resolve(import.meta.dir,"../compiler"),file=join(base,"rustc_type_ir/src/fast_reject.rs");
    const source=`use crate::inherent::*;
use crate::{self as ty,Interner};
pub fn index<I:Interner>(p:I::ParamTy)->u32 {p.index()}
pub fn kind<I:Interner>(ty:I::Ty)->ty::TyKind<I> {ty.kind()}`;
    for(const arch of ["arm64","x64"]){
      const ts=await execute(dir,base,file,arch,source,`import {index} from "./rustc_type_ir/src/fast_reject";
class Param { constructor(readonly id:number){} index(){return this.id;} }
type Context={readonly ParamTy:Param,readonly Ty:never};
console.log(index<Context>(new Param(73)));`,"73\n");
      expect(ts).toContain("I extends Interner<I>");
      expect(ts).toContain('ty: I["Ty"]');
      expect(ts).toContain("ty.kind()");
    }
    for(const change of ["ty.index()","p.kind()","ty.kind(1)"]){
      expect(()=>render(base,file,join(dir,"bad"),"arm64",source.replace("ty.kind()",change))).toThrow(SyntaxError);
    }
  }finally{rmSync(dir,{force:true,recursive:true});}
},120000);

test("multiple methods on a bound receiver share the verified type inherited from its parent",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-projected-parent-"));
  const model=`pub trait Types {type Value;}
pub trait Reader:Types {
    fn get(&self)->Self::Value;
    fn count(&self)->u32;
}
pub trait Extra {fn count(&self)->bool;}
pub trait Index {
    type Entry;
    type Row:Reader<Value=Self::Entry> + Extra;
    fn row(&self)->Self::Row;
}`;
  const input=`use crate::model::{Index, Reader};
pub fn fetch<I:Index>(idx:&I)->I::Entry {idx.row().get()}
pub fn count<I:Index>(idx:&I)->u32 {idx.row().count()}`;
  try{
    const base=join(dir,"sample"),file=join(base,"src/input.rs");
    await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"');
    await Bun.write(join(base,"src/lib.rs"),"pub mod input; pub mod model;");
    await Bun.write(join(base,"src/model.rs"),model);
    await Bun.write(file,input);
    const ts=await execute(dir,base,file,"arm64",input,`import {fetch,count} from "./src/input";
class Row {
    declare readonly Value:string;
    get(){return "查詢";}
    count(){return 7;}
}
class Lookup {
    declare readonly Row:Row;
    declare readonly Entry:string;
    row(){return new Row();}
}
const data=new Lookup(),key:string=fetch(data);
console.log(key,count(data));`,"查詢 7\n");
    expect(ts).toContain("idx.row().get()");
    const conflict=input.replace(", Reader",", Reader, Extra as _");
    await Bun.write(file,conflict);
    expect(()=>render(base,file,join(dir,"bad"),"arm64",conflict)).toThrow(SyntaxError);
  }finally{rmSync(dir,{force:true,recursive:true});}
},120000);

test("a real CodegenCx resolves a supertrait method whose Value belongs to BackendTypes",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-codegen-projections-"));
  try{
    const base=resolve(import.meta.dir,"../compiler"),file=join(base,"rustc_codegen_ssa/src/mir/rvalue.rs");
    const source=`use crate::traits::*;
pub fn flag<'a,'tcx,Bx:BuilderMethods<'a,'tcx>>(bx:&Bx,value:bool)->Bx::Value {
    bx.cx().const_bool(value)
}
pub fn implicit<'a,'tcx,Bx:BuilderMethods<'a,'tcx>>(bx:&Bx,value:bool)->Bx::Value {
    bx.const_bool(value)
}`;
    for(const arch of ["arm64","x64"]){
      const ts=await execute(dir,base,file,arch,source,`import {flag,implicit} from "./rustc_codegen_ssa/src/mir/rvalue";
class Context {
    declare readonly Value:string;
    const_bool(v:boolean){return v ? "開" : "關";}
}
class Builder {
    declare readonly Value:string;
    declare readonly CodegenCx:Context;
    calls=0;
    deref(){this.calls++;return new Context();}
    cx(){return new Context();}
}
const b=new Builder(),v:string=flag(b,true);
console.log(v,implicit(b,false),b.calls);`,"開 關 1\n");
      expect(ts).toContain("bx.cx().const_bool(value)");
      expect(ts).toContain("bx.deref().const_bool(value)");
    }
  }finally{rmSync(dir,{force:true,recursive:true});}
},120000);

test("generic autoderef needs the real standard trait, a visible method and shared access",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-parameter-deref-"));
  const model=`use std::ops::Deref as Access;
pub trait Read {fn value(&self)->i32;}
pub trait Store:Access<Target=Self::Handle> {
    type Handle:Read;
    type Other;
    fn cx(&self)->&Self::Handle;
}`;
  const input=`use crate::model::{Store,Read};
pub fn get<S:Store>(s:&S)->i32 {s.value()}`;
  try{
    const base=join(dir,"sample"),file=join(base,"src/input.rs");
    await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"');
    await Bun.write(join(base,"src/lib.rs"),"pub mod input; pub mod model;");
    async function run(m=model,s=input){
      await Bun.write(file,s);await Bun.write(join(base,"src/model.rs"),m);
      return ()=>render(base,file,join(dir,"out"),"arm64",s);
    }
    expect((await run())().ts).toContain("s.deref().value()");
    expect(await run(model,input.replace(",Read",""))).toThrow(SyntaxError);
    for(const m of [
      model.replace("use std::ops::Deref as Access;","pub trait Access {type Target;}"),
      model.replace(":Access<Target=Self::Handle>",""),
      model.replace("Target=Self::Handle","Target=Self::Other"),
      model.replace("value(&self)","value(&mut self)"),
      model.replace("value(&self)","value(self)"),
      model.replace("fn cx","fn deref"),
    ])expect(await run(m),m).toThrow(SyntaxError);
  }finally{rmSync(dir,{force:true,recursive:true});}
});

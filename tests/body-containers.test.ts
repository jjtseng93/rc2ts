import {expect,test} from "bun:test";
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {dirname,join} from "node:path";
import {tmpdir} from "node:os";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";

// These small indexed crates exercise declaration lookup independently of a
// Rust checkout. All execution below uses the actual compatibility classes.
const cell=`
use crate::clone::Clone;
use crate::marker::Copy;
pub struct Cell<T> { value:T }
impl<T> Cell<T> {
    pub fn new(value:T)->Self { Cell { value } }
    pub fn set(&self, value:T) { self.replace(value); }
    pub fn replace(&self, value:T)->T { self.value }
}
impl<T:Copy> Cell<T> { pub fn get(&self)->T { self.value } }
impl<T:Copy> Clone for Cell<T> { fn clone(&self)->Self { Cell::new(self.get()) } }
pub struct Ref<'a,T>(&'a T);
pub struct RefMut<'a,T>(&'a mut T);
pub struct RefCell<T:?Sized> { item:T }
impl<T> RefCell<T> { pub fn new(item:T)->Self { Self { item } } }
impl<T:?Sized> RefCell<T> {
    pub fn borrow(&self)->Ref<'_,T> { Ref(&self.item) }
    pub fn borrow_mut(&self)->RefMut<'_,T> { RefMut(&mut self.item) }
}
`;
const pointer=(name:string)=>`
use core::clone::Clone;
use core::ops::Deref;
use core::convert::AsRef;
pub struct ${name}<T:?Sized>(T);
impl<T> ${name}<T> {pub fn new(data:T)->Self { ${name}(data) }}
impl<T:?Sized> ${name}<T> {pub fn ptr_eq(this:&Self,other:&Self)->bool { core::ptr::eq(this,other) }}
impl<T:?Sized> Deref for ${name}<T>{type Target=T; fn deref(&self)->&T{&self.0}}
impl<T:?Sized> AsRef<T> for ${name}<T>{fn as_ref(&self)->&T{self}}
impl<T:?Sized> Clone for ${name}<T>{
    fn clone(&self)->Self{
        let ptr = Self::as_ptr(self);
        unsafe {
            Self::increment_strong_count(ptr);
            Self::from_raw(ptr)
        }
    }
}
`;
const vector=`
use core::ops::{Deref,DerefMut};
pub struct ThinVec<T>(Vec<T>);
impl<T> Default for ThinVec<T>{fn default()->ThinVec<T>{ThinVec::new()}}
impl<T> ThinVec<T>{
    pub const fn new()->Self{ThinVec(Vec::new())}
    pub fn push(&mut self,value:T){self.0.push(value)}
    pub fn pop(&mut self)->Option<T>{ self.0.pop() }
    pub fn clear(&mut self){self.0.clear()}
    pub fn len(&self)->usize{self.0.len()}
    pub fn is_empty(&self)->bool{self.0.is_empty()}
    pub fn as_slice(&self)->&[T]{ self.0.as_slice() }
    pub fn as_mut_slice(&mut self)->&mut [T]{ self.0.as_mut_slice() }
}
impl<T> Deref for ThinVec<T>{type Target=[T];fn deref(&self)->&[T]{self.as_slice()}}
impl<T> DerefMut for ThinVec<T>{fn deref_mut(&mut self)->&mut [T]{self.as_mut_slice()}}
`;
function setup(dir:string,source:string,arch="arm64",cells=cell,thin=vector,model="pub struct Counter { pub count: u32 }"){
  const base=join(dir,"app"),out=join(dir,"out",arch),sys=join(dir,"lib"),pkg=join(dir,"thin-vec-0.2.1");
  function write(path:string,data:string){
    mkdirSync(dirname(path),{recursive:true});
    writeFileSync(path,data);
  }
  function crate(path:string,name:string,code:string,deps=""){
    write(join(path,"Cargo.toml"),'[package]\nname="'+name+'"\nversion="0.2.1"\nedition="2024"\n'+deps);
    write(join(path,"src/lib.rs"),code);
  }
  crate(join(sys,"core"),"core",`
pub mod cell;
pub mod iter { pub mod traits {
    pub mod collect {pub trait IntoIterator {type Item;type IntoIter;fn into_iter(self)->Self::IntoIter;}}
    pub mod iterator {pub trait Iterator {type Item;fn next(&mut self)->Option<Self::Item>;}}
    pub mod double_ended {pub trait DoubleEndedIterator:super::iterator::Iterator {fn next_back(&mut self)->Option<Self::Item>;}}
    pub mod exact_size {pub trait ExactSizeIterator:super::iterator::Iterator {}}
} }
pub mod slice {pub mod iter {pub struct Iter<'r,T>(&'r [T]);pub struct IterMut<'r,T>(&'r mut [T]);} pub use self::iter::{Iter,IterMut};}
pub mod clone { pub trait Clone {fn clone(&self)->Self;} }
pub mod marker { pub trait Copy {} }
pub mod default { pub trait Default {fn default()->Self;} }
pub mod convert { pub trait AsRef<T:?Sized> {fn as_ref(&self)->&T;} }
pub mod ops {
    pub trait Deref {type Target;fn deref(&self)->&Self::Target;}
    pub trait DerefMut:Deref {fn deref_mut(&mut self)->&mut Self::Target;}
}
`);
  write(join(sys,"core/src/cell.rs"),cells);
  crate(join(sys,"alloc"),"alloc","pub mod sync; pub mod rc;",'[dependencies]\ncore={path="../core"}');
  write(join(sys,"alloc/src/sync.rs"),pointer("Arc"));
  write(join(sys,"alloc/src/rc.rs"),pointer("Rc"));
  crate(join(sys,"std"),"std",`
pub use core::{cell,clone,ops,convert};
pub use alloc::{sync,rc};
pub mod prelude { pub mod rust_2024 {
    pub use core::{clone::Clone,marker::Copy,convert::AsRef,default::Default};
} }
`,'[dependencies]\ncore={path="../core"}\nalloc={path="../alloc"}');
  crate(pkg,"thin-vec",thin);
  crate(base,"app","pub mod model; pub mod consumer;",'[dependencies]\nthin-vec="0.2.1"');
  const file=join(base,"src/consumer.rs");
  write(file,source);
  write(join(base,"src/model.rs"),model);
  const index=moduleIndex(base,out,hostCfg(arch,"linux"),new Map(),sys,[pkg]);
  const resolver=index.resolver(file,index.target(file),()=>undefined,true),ctx=resolver.recordIndex!();
  return {index,out,file,ctx,emit:()=>bodyModule(rustTokens(source,true),ctx,resolver)};
}
const cases=[
`use std::cell::Cell as Slot;
pub fn get(raw:&Slot<u32>)->u32{raw.get()}
pub fn set(raw:&Slot<u32>,next:u32)->u32 {let old=raw.replace(next);raw.set(old+next);raw.get()}
pub fn create(n:u32)->Slot<u32>{Slot::new(n)}
pub fn cloned(n:&Slot<u32>)->Slot<u32>{n.clone()}`,
`use std::cell::RefCell as Guarded;
use crate::model::Counter;
pub fn create(item:Counter)->Guarded<Counter>{Guarded::new(item)}
pub fn read(raw:&Guarded<Counter>)->u32 {raw.borrow().count}
pub fn add(raw:&Guarded<Counter>,n:u32)->u32 {
   raw.borrow_mut().count += n;
   raw.borrow().count
}
pub fn conflict(raw:&Guarded<Counter>)->u32 {
    let first=raw.borrow();
    let mut second=raw.borrow_mut();
    second.count += first.count;
    second.count
}
pub fn both(raw:&Guarded<Counter>)->u32 {let a=raw.borrow();let b=raw.borrow();a.count + b.count}`,
`use std::sync::Arc as Shared;
use std::rc::Rc as Local;
use crate::model::Counter;
pub fn arc(item:Counter)->Shared<Counter>{Shared::new(item)}
pub fn rc(item:Counter)->Local<Counter>{Local::new(item)}
pub fn same(t:&Shared<Counter>)->bool {let other=Shared::clone(t); Shared::ptr_eq(t,&other)}
pub fn read(t:&Local<Counter>)->u32{t.count}
pub fn cloned(t:&Local<Counter>)->Local<Counter>{t.clone()}
pub fn view(t:&Shared<Counter>)->&Counter {t.as_ref()}`,
`use thin_vec::ThinVec as Bag;
pub fn blank()->Bag<u32>{Bag::default()}
pub fn initial()->Bag<char>{Default::default()}
pub fn create(n:u32)->Bag<u32>{let mut v:Bag<u32>=Bag::new();v.push(n);v}
pub fn read(v:&Bag<u32>)->usize{v.len()}
pub fn add(v:&mut Bag<u32>,n:u32){v.push(n);}
pub fn first(v:&Bag<u32>)->u32{v[0]}
pub fn view(v:&Bag<u32>)->&[u32]{v}`
];
const runs=[
  [`import {create,get,set,cloned} from "./src/consumer";
const raw=create(5),other=cloned(raw);
console.log(set(raw,7),get(raw),get(other));`, "12 12 5\n"],
  [`import {create,read,add,conflict,both} from "./src/consumer";
const raw=create({count:2});
console.log(read(raw),add(raw,4),both(raw));
try { conflict(raw); } catch { console.log("conflict"); }
console.log(add(raw,3),read(raw));`, "2 6 12\nconflict\n9 9\n"],
  [`import {arc,rc,same,read,cloned,view} from "./src/consumer";
import {Arc,Rc} from "@rc2ts/collections";
const raw=arc({count:4});
console.log(same(raw),Arc.get_mut(raw)!==null,view(raw).count);
const other=rc({count:9});
const out=cloned(other);
console.log(Rc.ptr_eq(other,out),read(out));
raw.release();
other.release();
out.release();`, "true true 4\ntrue 9\n"],
  [`import {create,read,add,first,view,blank,initial} from "./src/consumer";
if(blank().len()||initial().len()||blank()===blank())throw Error("default vector");
const v=create(4);
add(v,6);
console.log(read(v),first(v),view(v)[1]);`, "2 4 6\n"]
];
test("configured container definitions, aliases, ownership and scoped borrows run on both targets",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-containers-"));
  try{
    for(const arch of ["arm64","x64"]){
      for(const [i,c] of cases.entries()){
        const {index,out,file,emit}=setup(dir,c,arch);
        const code=emit();
        if(i===0)expect(code).toContain("Cell as Slot");
        if(i===1){
          expect(code).toContain("using first = raw.borrow();");
          expect(code).toContain("using second = raw.borrow_mut();");
          expect(code).toContain("using $0 = raw.borrow_mut();");
        }
        if(i===2)expect(code).toContain("using other = Shared.clone(t);");
        if(i===3)expect(code).toContain("return v.as_slice();");
        await Bun.write(index.target(file),code);
        await index.writePaths(new Map([[file,code]]));
        const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
        const [runner,expected]=runs[i];
        await Bun.write(main,runner);
        expect(auditProbe(dir,index.target(file),cfg).causes).toBe(0);
        const {probe,causes,log}=buildProbe(dir,main,cfg);
        expect(causes,log).toBe(0);
        for(const command of [[process.execPath,main],[probe]]){
          const result=Bun.spawnSync(command,{cwd:out});
          expect(result.exitCode,result.stderr.toString()).toBe(0);
          expect(result.stdout.toString()).toBe(expected);
        }
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);
test("a spelling, unrelated declaration or incompatible library API cannot select a runtime",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-container-origin-"));
  try{
    const get=`use std::cell::Cell;pub fn read(x:&Cell<u32>)->u32{x.get()}`;
    const set=`use std::cell::Cell;pub fn write(x:&Cell<u32>){x.set(4)}`;
    const push=`use thin_vec::ThinVec;pub fn write(x:&mut ThinVec<u32>){x.push(4)}`;
    const wrong=[
      [get,cell.replace("fn get(&self)->T","fn get(&self)->bool")],
      [get,cell.replace("pub fn get","fn get")],
      [get,cell.replace("impl<T:Copy> Cell","impl<T> Cell")],
      [get,cell.replace("use crate::marker::Copy;","pub trait Copy {}")],
      [get,cell+"impl<T:Copy> Cell<T> {pub fn get(&self)->T{self.value}}"],
      [get.replaceAll("u32","String"),cell],
      [set,cell.replace("fn set(&self","fn set(&mut self")],
      [set.replace("x.set(4)","x.set(false)"),cell],
      [push,cell,vector.replace("pub fn push","fn push")],
      [push,cell,vector.replace("fn push(&mut self,value:T)","fn push(&self,value:T)")],
      [push.replace("&mut ThinVec","&ThinVec"),cell],
      [push.replace("x.push(4)","x.push(true)"),cell],
    ];
    for(const [i,[src,c,v]] of wrong.entries())
      expect(setup(dir,src,"arm64",c,v).emit,"case "+i).toThrow(SyntaxError);
    expect(setup(dir,get.replace("std::cell","crate::model"),"arm64",cell,vector,"pub struct Cell<T>(T);").emit).toThrow(SyntaxError);
    const noLib=setup(dir,get),base=join(dir,"app");
    const bare=moduleIndex(base,join(dir,"unverified"),hostCfg("arm64","linux"));
    const resolver=bare.resolver(noLib.file,bare.target(noLib.file),()=>undefined,true);
    expect(()=>bodyModule(rustTokens(get,true),resolver.recordIndex!(),resolver)).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test("loans cannot escape their scope or be mutated through a shared receiver",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-container-rejections-"));
  try{
    const caller=(source:string,output="u32")=>`use std::cell::RefCell;
use crate::model::Counter;
pub fn read(x:&RefCell<Counter>)->${output} { ${source} }`;
    const invalid=[
      caller("let a=x.borrow(); a.count=9; a.count"),
      caller("let a=x.borrow_mut(); a.count=9; a.count"),
      caller("x.borrow().count=9; 0"),
      caller("x.borrow().count+x.borrow_mut().count"),
      caller("let a=x.borrow(); a","&Counter"),
      caller("let a=x.borrow(); &a.count","&u32"),
      caller("let a=x.borrow(); let b=a; b.count"),
      caller("let a=x.borrow(); let f=|| a.count; f()"),
      caller("let a=x.borrow(); drop(a); 0"),
      caller("x.borrow()","&Counter"),
      caller("x.borrow_mut()","&mut Counter"),
      caller("let a=x.borrow(); *a","Counter"),
    ];
    for(const [i,src] of invalid.entries())expect(setup(dir,src).emit,"case "+i).toThrow(SyntaxError);
    const own=`use std::sync::Arc; use crate::model::Counter;
pub fn get(raw:&mut Arc<Counter>)->u32{raw.count=4;raw.count}`;
    expect(setup(dir,own).emit).toThrow(SyntaxError);
    expect(setup(dir,own.replace("raw.count=4;raw.count","raw.clone().count")).emit).toThrow(SyntaxError);
    expect(setup(dir,own.replace("raw.count=4;raw.count","Arc::get_mut(raw).count")).emit).toThrow(SyntaxError);
    expect(setup(dir,own.replace("raw.count=4;raw.count","let a=raw.clone();a.count")).emit()).toContain("using a = Arc.clone(raw)");
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test("empty ThinVec resolves its element from an actual push or enclosing return",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-thin-infer-"));
  try{
    const body=`use thin_vec::ThinVec as Buffer;
pub fn first(n: u32) -> u32 { let mut v=Buffer::new(); v.push(n); v[0] }
pub fn empty() -> Buffer<u32> { let v=Buffer::new(); v }`;
    const code=setup(dir,body).emit();
    expect(code).toContain("let v: Buffer<u32> = Buffer.new();");
    expect(code).toContain("let v: Buffer<u32> = Buffer.new<u32>();");
    expect(setup(dir,body.replace("v.push(n); v[0]","n")).emit).toThrow(SyntaxError);
    expect(setup(dir,body.replace("v[0]","v.push(false);v[0]")).emit).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test("nested external fields publish the same provider types as the executable view",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-container-inputs-"));
  try{
    const source=`use crate::model::Inputs;
pub fn get(raw:&Inputs)->u32 {
    let n=raw.item.borrow().count;
    raw.active.set(true);
    n+raw.other.count+raw.values[0]
}`;
    const model=`use std::cell::{RefCell,Cell};
use std::sync::Arc;
use thin_vec::ThinVec;
pub struct Counter {pub count:u32}
pub struct Inputs {
    pub item:RefCell<Counter>,
    pub active:Cell<bool>,
    pub other:Arc<Counter>,
    pub values:ThinVec<u32>
}`;
    const {index,file,out,emit}=setup(dir,source,"arm64",cell,vector,model);
    const code=emit();
    await Bun.write(index.target(file),code);
    await index.writePaths(new Map([[file,code]]));
    const input=await Bun.file(join(out,"src/@consumer.d.ts")).text();
    expect(input).toContain('item: import("@rc2ts/sync").RefCell<Counter>');
    expect(input).toContain('active: import("@rc2ts/compat").Cell<bool>');
    expect(input).toContain('other: import("@rc2ts/collections").Arc<Counter>');
    expect(input).toContain('values: import("@rc2ts/collections").ThinVec<u32>');
    expect(auditProbe(dir,index.target(file),join(out,"tsconfig.json")).causes).toBe(0);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("source aliases of ThinVec retain the imported type and construct the checked element",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-vec-alias-"));
  const model=`use thin_vec::ThinVec as Storage;
pub type Buffer<T> = Storage<T>;
pub type Text = Storage<char>;`;
  const source=`use crate::model::{Buffer as Values, Text};
pub fn fresh()->Text{Default::default()}
pub fn start(raw:u32)->Values<u32>{
    let mut words:Values<u32> = Values::new();
    words.push(raw);
    words
}
pub fn update(words:&mut Values<u32>, value:u32)->usize{
    words.push(value);
    words.len()
}
pub fn letters()->Text{
    let mut text = Text::new();
    text.push('🦀');
    text.push('漢');
    text
}
pub fn count(text:&Text)->usize{ text.len() }`;
  try{
    for(const arch of ["arm64","x64"]){
      const input=arch==="arm64"?source:source.replace("use crate::model::{Buffer as Values, Text};","use crate::model as store;")
        .replaceAll("Values","store::Buffer").replaceAll("Text","store::Text");
      const rs=arch==="arm64"?input:"use crate::model::Text; "+input+
        "pub fn direct()->store::Text{Text::new()}";
      const {index,out,file,emit}=setup(dir,rs,arch,cell,vector,model);
      const code=emit();
      expect(code).toContain(arch==="arm64"?"Buffer as Values":"model as store");
      expect(code).toContain(arch==="arm64"?"Values.new<u32>()":"store.Buffer.new<u32>()");
      expect(code).toContain("Text.new<char>()");
      if(arch==="x64")expect(code).toContain("return Text.new<char>()");
      await Bun.write(index.target(file),code);
      await index.writePaths(new Map([[file,code]]));
      const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
      await Bun.write(main,`import {start,update,letters,count,fresh} from "./src/consumer";
if(fresh().len()||fresh()===fresh())throw Error("default alias");
const numbers=start(4),text=letters();
console.log(update(numbers,9),numbers.as_slice().join(","),count(text),text.as_slice().join(""));`);
      expect(auditProbe(dir,index.target(file),cfg).causes).toBe(0);
      const {probe,causes,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const r=Bun.spawnSync(cmd,{cwd:out});
        expect(r.exitCode,r.stderr.toString()).toBe(0);
        expect(r.stdout.toString()).toBe("2 4,9 2 🦀漢\n");
      }
    }
    for(const [code,defs,storage] of [
      [source.replace("text.push('漢')","text.push(4u32)"),model,vector],
      [source.replace("&mut Values","&Values"),model,vector],
      [source,model.replace("Buffer<T> = Storage<T>","Buffer<T> = Storage<Option<T>>"),vector],
      [source,model.replace("use thin_vec::ThinVec as Storage;","pub struct Storage<T>(T);"),vector],
      [source,model,vector.replace("new()->Self","new(x:T)->Self")],
      [source,model,vector.replace("fn default()","fn default(n:T)")],
      [source,model,vector.replace("impl<T> Default","impl<T> Other")],
    ])expect(setup(dir,code,"arm64",cell,storage,defs).emit).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

const iterableVector=vector+`
use core::iter::traits::{collect::IntoIterator,iterator::Iterator,double_ended::DoubleEndedIterator,exact_size::ExactSizeIterator};
use core::slice;
pub struct IntoIter<T>(ThinVec<T>);
impl<T> Iterator for IntoIter<T> {
    type Item=T;
    fn next(&mut self)->Option<T>{if self.0.is_empty(){None}else{Some(self.0.0.remove(0))}}
}
impl<T> DoubleEndedIterator for IntoIter<T>{fn next_back(&mut self)->Option<T>{self.0.pop()}}
impl<T> ExactSizeIterator for IntoIter<T>{}
impl<T> IntoIterator for ThinVec<T> {
    type Item=T;
    type IntoIter=IntoIter<T>;
    fn into_iter(self)->IntoIter<T>{IntoIter(self)}
}
impl<'q,T> IntoIterator for &'q ThinVec<T>{
    type Item=&'q T;
    type IntoIter=slice::Iter<'q,T>;
    fn into_iter(self)->slice::Iter<'q,T>{self.iter()}
}
impl<'q,T> IntoIterator for &'q mut ThinVec<T>{
    type Item=&'q mut T;
    type IntoIter=slice::IterMut<'q,T>;
    fn into_iter(self)->slice::IterMut<'q,T>{self.iter_mut()}
}`;
const loops=`
use thin_vec::ThinVec as Bag;
use crate::model::Counter;
pub fn add(v:&Bag<i32>)->i32 {let mut n=0; for i in v {n+=*i;} n}
pub fn last(v:&Bag<i32>)->Option<&i32>{v.into_iter().next_back()}
pub fn front(v:Bag<i32>)->Option<i32>{v.into_iter().next()}
pub fn increment(input:&mut Bag<Counter>){for c in input {c.count+=1;}}
pub fn read(v:Option<&Bag<i32>>)->Option<&i32>{v.into_flat_iter().next_back()}
pub fn total(v:Option<Bag<i32>>)->i32{let mut n=0;for i in v.into_flat_iter(){n+=i;} n}
pub fn from_slice(v:Option<&[i32]>)->Option<&i32>{v.into_flat_iter().next()}`;
test("ThinVec consumes owned storage and borrows through original typed cursors",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-thin-it-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {index,out,file,emit}=setup(dir,loops,arch,cell,iterableVector);
      const code=emit(),target=index.target(file);
      expect(code).toContain("for (let i of new Iter(v.as_slice()))");
      expect(code).toContain("new Iter(v.drain()).next()");
      expect(code).toContain("Iter.mutable(input.as_mut_slice())");
      expect(code).toContain("Iter.into_flat_iter((v)?.as_slice())");
      expect(code).toContain("Iter.into_flat_iter((v)?.drain())");
      await Bun.write(target,code);
      await index.writePaths(new Map([[file,code]]));
      const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
      await Bun.write(main,`import {add,last,front,increment,read,total,from_slice} from "./src/consumer";
import {ThinVec} from "@rc2ts/collections";
const nums=ThinVec.collect([4,2,7]),empty=ThinVec.new<number>();
if(add(nums)!==13||last(nums)!==7||read(nums)!==7||read(empty)!==null||read(null)!==null||last(empty)!==null)throw Error("borrow");
if(from_slice([3])!==3||from_slice([])!==null||from_slice(null)!==null)throw Error("slice");
if(total(nums)!==13||nums.len()!==0||total(null)!==0)throw Error("flatten");
const next=ThinVec.collect([9,10]);
if(front(next)!==9||next.len()!==0)throw Error("owned");
const first={count:4},second={count:7},items=ThinVec.collect([first,second]);
increment(items);
if(first.count!==5||second.count!==8||items.len()!==2)throw Error("mut");`);
      const a=auditProbe(dir,target,cfg);
      expect(a.causes,a.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const command of [[process.execPath,main],[probe]]){
        const result=Bun.spawnSync(command,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
      }
      const invalid=join(out,"invalid.js");
      await Bun.write(invalid,`import {increment} from "./src/consumer";
import {ThinVec} from "@rc2ts/collections";
try { increment(ThinVec.collect([3])); throw Error("accepted a scalar"); }
catch(e) { if(!(e instanceof TypeError)||e.message!=="expected mutable record")throw e; }`);
      const bad=Bun.spawnSync([process.execPath,invalid],{cwd:out});
      expect(bad.exitCode,bad.stderr.toString()).toBe(0);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("ThinVec requires each concrete IntoIterator contract, method result and lifetime",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-thin-it-invalid-"));
  try{
    for(const [from,to] of [
      ["for &'q mut ThinVec<T>","for &'q mut [T]"],["&'q T;","&'static T;"],
      ["fn into_iter(self)->slice::Iter","fn changed(self)->slice::Iter"],
      ["impl<T> DoubleEndedIterator","impl<T> Iterator"],["type IntoIter=IntoIter<T>;","type IntoIter=T;"],
      ["slice::Iter<'q,T>;","slice::Iter<'q,u32>;"],["->IntoIter<T>","->Option<T>"]
    ])expect(setup(dir,loops,"arm64",cell,iterableVector.replace(from,to)).emit).toThrow(SyntaxError);
    const wrong="pub fn flat(v:Option<&i32>){let i=v.into_flat_iter();}";
    expect(setup(dir,wrong).emit).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

const literalVector=vector.replace("pub const fn new()",`
    pub fn with_capacity(cap:usize)->Self{ThinVec(Vec::with_capacity(cap))}
    pub const fn new()`)+`
#[macro_export]
macro_rules! thin_vec {
    (@UNIT $($t:tt)*) => (());
    ($elem:expr; $n:expr) => ({let mut vec=$crate::ThinVec::new();vec.resize($n,$elem);vec});
    () => {$crate::ThinVec::new()};
    ($($x:expr),*) => ({
        let len = [$($crate::thin_vec!(@UNIT $x)),*].len();
        let mut vec = $crate::ThinVec::with_capacity(len);
        $(vec.push($x);)*
        vec
    });
    ($($x:expr,)*) => ($crate::thin_vec![$($x),*]);
}`;
const literalSource=`
use thin_vec::{ThinVec as Bag,thin_vec as rows};
pub fn build(mut next:impl FnMut()->i32)->Bag<i32> { rows![next(),next(),-1,] }
pub fn empty()->Bag<i32>{rows![]}
pub fn deferred(n:i32)->Bag<i32>{let mut items=rows![];items.push(n);items}
pub fn inferred(n:i32)->i32 {let items=rows![n,n+2];items[1]}
pub fn qualified(n:i32)->Bag<i32> {thin_vec::thin_vec![n]}
pub fn shadow(rows:i32)->Bag<i32>{rows![rows]}
pub fn later(n:i32)->i32{let mut v=rows![];v.push(n);v[0]}
`;
test("thin_vec! resolves its defining crate and evaluates each list element once",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-thin-lit-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {index,out,file,emit}=setup(dir,literalSource,arch,cell,literalVector);
      const code=emit(),target=index.target(file);
      expect(code).toContain("thin_vec as rows");
      expect(code).toContain("rows(next(), next(), -1)");
      expect(code).toContain("return rows<i32>();");
      expect(code).toContain("let items = rows(n, n + 2);");
      expect(code).toContain("return rows($rows);");
      expect(code).toContain("let v: Bag<i32> = rows();");
      await Bun.write(target,code);
      await index.writePaths(new Map([[file,code]]));
      const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
      await Bun.write(main,`import {build,empty,deferred,inferred,qualified,shadow,later} from "./src/consumer";
let calls=0;
function next(){return ++calls;}
if(build(next).as_slice().join(",")!=="1,2,-1"||calls!==2)throw Error("order");
if(empty()===empty()||empty().len()!==0)throw Error("fresh");
if(later(9)!==9||shadow(10).as_slice()[0]!==10)throw Error("scope");
if(deferred(5).as_slice()[0]!==5||inferred(8)!==10||qualified(11).as_slice()[0]!==11)throw Error("inference");`);
      const a=auditProbe(dir,target,cfg);
      expect(a.causes,a.log).toBe(0);
      const {probe,causes,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const command of [[process.execPath,main],[probe]]){
        const result=Bun.spawnSync(command,{cwd:out});
        expect(result.exitCode,result.stderr.toString()).toBe(0);
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("thin_vec! rejects altered expansion, wrong methods, repetitions and mismatched elements",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-thin-invalid-"));
  try{
    for(const [from,to] of [
      ["vec.push($x)","vec.push(0)"],["=> (());","=> ($($t)*);"],
      ["let len = [","let len = [0,"],["with_capacity(cap:usize)","with_capacity(cap:i32)"],
      ["self,value:T","self,value:i32"],["$($x),*]);","$($x),*,0]);"]
    ])expect(setup(dir,literalSource,"arm64",cell,literalVector.replace(from,to)).emit).toThrow(SyntaxError);
    for(const replacement of ["rows![1;3]","rows![1,true]","rows![true]"])
      expect(setup(dir,literalSource.replace("rows![next(),next(),-1,]",replacement),"arm64",cell,literalVector).emit)
        .toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

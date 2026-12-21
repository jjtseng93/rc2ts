import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {moduleIndex} from "../src/modules";
import {borrowedBase,fieldAt,id} from "../src/receiver-inputs";
import {ty} from "../src/receiver-types";

test("qualified Deref accepts a stored reference or a field borrow with anonymous lifetimes",()=>{
  const compiler=join(import.meta.dir,"../compiler"),index=moduleIndex(compiler,join(import.meta.dir,"../output"));
  const scopeOf=(path:string)=>{
    const file=join(compiler,path+".rs");
    return index.resolver(file,index.target(file),()=>undefined,true).recordIndex!().scope;
  };
  const caller=scopeOf("rustc_mir_transform/src/remove_place_mention");
  const wrapper=caller.find(["crate","PassCtx"])!;
  const value=ty(wrapper.name,[ty("$_")],wrapper);
  const session=borrowedBase(wrapper)!;
  expect(id(session.binding!)).toBe("rustc_session::session::Session");
  expect(borrowedBase(session.binding!)!.name).toBe("EarlySession");
  expect(()=>fieldAt(value,"session",caller)).toThrow("private");
  expect(fieldAt(value,"session",wrapper.owner).borrow).toBe("shared");
  const opts=fieldAt(value,"opts",caller);
  const unstable=fieldAt(opts,"unstable_opts",caller);
  expect(opts.binding?.expandedRecord?.vis).toBe("pub");
  expect(unstable.binding?.expandedRecord?.vis).toBe("pub");
  expect(fieldAt(unstable,"mir_preserve_ub",caller)).toEqual(ty("bool"));
  expect(()=>fieldAt(unstable,"not_a_setting",caller)).toThrow();
  for(const name of ["rustc_ast_pretty/src/pprust/state","rustc_hir_pretty/src/lib"]){
    const base=borrowedBase(scopeOf(name).find(["State"])!)!;
    expect(id(base.binding!)).toBe("rustc_ast_pretty::pp::Printer");
  }
  // The stored Option<Box<_>> in Diag additionally needs a checked
  // as_ref/unwrap operation. A field-only projection must reject it.
  expect(()=>borrowedBase(scopeOf("rustc_errors/src/diagnostic").find(["Diag"])!)).toThrow();
},60_000);

const model=`
use std::ops::Deref as Route;
macro_rules! record {
    ($id:ident, $field:ident: $ty:ty) => { pub struct $id { pub $field:$ty } };
}
record!(Panel,溫度:u32);
pub struct Data<T> { pub reading:T, pub panel:Panel }
pub struct Link<'a,T> { inner:&'a Data<T> }
impl<T> Route for Link<'_,T> {
    type Target = Data<T>;
    fn deref(&self)->&Self::Target{ self.inner }
}
pub struct Mask { reading: bool, storage:Data<u8> }
impl std::ops::Deref for Mask {
    type Target=Data<u8>;
    fn deref(&self)->&Self::Target{ &self.storage }
}
`;

test("Deref field lookup verifies the defining scope, bounds, generics and private shadows",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-field-")),input=join(dir,"in");
  const file=join(input,"device/src/lib.rs"),child=join(input,"device/src/board.rs");
  try{
    await Bun.write(join(input,"device/Cargo.toml"),'[package]\nname="device"\nedition="2021"\n');
    await Bun.write(file,"mod board;");
    const check=async(source:string)=>{
      await Bun.write(child,source);
      const index=moduleIndex(input,join(dir,"out"));
      const caller=index.resolver(file,index.target(file),()=>undefined,true).recordIndex!().scope;
      const item=(name:string,...args:ReturnType<typeof ty>[])=>ty(name,args,caller.find(["board",name])!);
      const link=item("Link",ty("$_"),ty("i64")),mask=item("Mask");
      return {caller,link,mask,item};
    };
    const {caller,link,mask}=await check(model);
    expect(fieldAt(link,"reading",caller)).toEqual(ty("i64"));
    const panel=fieldAt(link,"panel",caller);
    expect(fieldAt(panel,"溫度",caller)).toEqual(ty("u32"));
    expect(()=>fieldAt(link,"inner",caller)).toThrow("private");
    expect(()=>fieldAt(mask,"reading",caller)).toThrow("private");
    expect(fieldAt(mask,"reading",mask.binding!.owner)).toEqual(ty("bool"));
    expect(fieldAt(mask,"panel",caller).name).toBe("Panel");
    const bad=[
      model.replace("Data<T>;","Data<u32>;"),
      model.replace("self.inner","&self.inner"),
      model.replace("self.inner","self.other"),
      model.replace("Self::Target","Data<bool>"),
      model.replace("&'a Data","&'a mut Data"),
      model.replace("use std::ops::Deref as Route;","pub trait Route { type Target; fn deref(&self)->&Self::Target; }"),
    ];
    for(const src of bad){
      const {link,caller}=await check(src);
      expect(()=>fieldAt(link,"reading",caller)).toThrow();
    }
    const loop=await check("pub struct A { next:B } pub struct B { next:A }"+
      "impl std::ops::Deref for A {type Target=B;fn deref(&self)->&Self::Target{&self.next}}"+
      "impl std::ops::Deref for B {type Target=A;fn deref(&self)->&Self::Target{&self.next}}");
    expect(()=>fieldAt(loop.item("A"),"missing",loop.caller)).toThrow("recursive Deref");
  }finally{rmSync(dir,{recursive:true,force:true});}
});

import {expect,test} from "bun:test";
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {dirname,join} from "node:path";
import {tmpdir} from "node:os";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";

const library=`
extern crate alloc;
use core::ops;
use alloc::vec::Vec;
pub unsafe trait Array {type Item;fn size()->usize;}
unsafe impl<E,const M:usize> Array for [E;M] {
    type Item=E;
    fn size()->usize {M}
}
pub struct SmallVec<B:Array> {data:Vec<B::Item>}
impl<B:Array> Default for SmallVec<B> {fn default()->Self{Self::new()}}
impl<B:Array> SmallVec<B> {
    pub fn new()->Self {Self{data:Vec::new()}}
    pub fn with_capacity(n:usize)->Self {Self{data:Vec::with_capacity(n)}}
    pub fn from_vec(data:Vec<B::Item>)->Self {Self{data}}
    pub fn into_vec(self)->Vec<B::Item> {self.data}
    pub fn push(&mut self,elem:B::Item){self.data.push(elem)}
    pub fn pop(&mut self)->Option<B::Item>{self.data.pop()}
    pub fn insert(&mut self,i:usize,x:B::Item){self.data.insert(i,x)}
    pub fn swap_remove(&mut self,i:usize)->B::Item{self.data.swap_remove(i)}
    pub fn len(&self)->usize{self.data.len()}
    pub fn as_slice(&self)->&[B::Item]{self.data.as_slice()}
    pub fn as_mut_slice(&mut self)->&mut [B::Item]{self.data.as_mut_slice()}
    pub fn clear(&mut self){self.data.clear()}
}
impl<B:Array> ops::Deref for SmallVec<B>{
    type Target=[B::Item];
    fn deref(&self)->&[B::Item]{self.as_slice()}
}
impl<B:Array> ops::DerefMut for SmallVec<B>{
    fn deref_mut(&mut self)->&mut [B::Item]{self.as_mut_slice()}
}
`;
const source=`
use smallvec::SmallVec as Bag;
pub fn empty<T>()->Bag<[T;2]>{Bag::new()}
pub fn blank()->Bag<[u32;4]>{Bag::default()}
pub fn owned(v:Bag<[i32;2]>)->Vec<i32>{v.into_vec()}
pub fn take(v:Vec<i32>)->Bag<[i32;2]>{Bag::from_vec(v)}
pub fn create(n:usize)->Bag<[i32;2]>{
    let mut v:Bag<[i32;2]>=Bag::with_capacity(n);
    v.push(7);
    v.push(8);
    v.push(9);
    v
}
pub fn update(v:&mut Bag<[i32;2]>)->i32{
    v.insert(0,6);
    v.swap_remove(1)
}
pub fn view(v:&Bag<[i32;2]>)->&[i32]{v}
pub fn reverse(v:&mut Bag<[i32;2]>){v.reverse();}
pub fn len(v:&Bag<[i32;2]>)->usize{v.len()}
pub fn read(v:&mut Bag<[i32;2]>)->Option<i32>{v.pop()}
pub fn clear(v:&mut Bag<[i32;2]>){v.clear();}
`;
function setup(dir:string,input=source,arch="arm64",model=library,name="smallvec"){
  const app=join(dir,"app"),out=join(dir,"out",arch),system=join(dir,"library"),pkg=join(dir,name+"-1.0.0");
  function write(path:string,text:string){
    mkdirSync(dirname(path),{recursive:true});
    writeFileSync(path,text);
  }
  function crate(path:string,id:string,code:string,deps=""){
    write(join(path,"Cargo.toml"),'[package]\nname="'+id+'"\nversion="1.0.0"\nedition="2024"\n'+deps);
    write(join(path,"src/lib.rs"),code);
  }
  crate(join(system,"core"),"core",`
pub mod ops {
    pub trait Deref {type Target;fn deref(&self)->&Self::Target;}
    pub trait DerefMut:Deref {fn deref_mut(&mut self)->&mut Self::Target;}
}
pub mod option { pub enum Option<T>{None,Some(T)} }
pub mod default { pub trait Default {fn default()->Self;} }
`);
  crate(join(system,"alloc"),"alloc","pub mod vec {pub struct Vec<T>(T);}");
  crate(join(system,"std"),"std",`
pub mod prelude { pub mod rust_2024 {pub use alloc::vec::Vec;pub use core::option::Option;pub use core::default::Default;} }
`,'[dependencies]\ncore={path="../core"}\nalloc={path="../alloc"}');
  crate(pkg,name,model);
  crate(app,"app","pub mod data;pub mod caller;",'[dependencies]\n'+name+'="1.0.0"');
  const file=join(app,"src/caller.rs");
  write(file,input);
  write(join(app,"src/data.rs"),'use smallvec::SmallVec;pub struct Inputs {pub rows:SmallVec<[u32;4]>}');
  const index=moduleIndex(app,out,hostCfg(arch,"linux"),new Map(),system,[pkg]);
  const target=index.target(file),r=index.resolver(file,target,()=>undefined,true);
  return {index,file,out,target,emit:()=>bodyModule(rustTokens(input,true),r.recordIndex!(),r)};
}
test("verified array backing retains its inline count and uses the shared Vec and slice APIs",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-smallvec-"));
  try{
    for(const arch of ["arm64","x64"]){
      const {index,out,file,target,emit}=setup(dir,source,arch);
      const code=emit();
      expect(code).toContain("SmallVec as Bag");
      expect(code).toContain("Bag.default<[u32, 4]>()");
      expect(code).toContain("Bag<[T, 2]>");
      expect(code).toContain("Bag.with_capacity<[i32, 2]>(n)");
      await Bun.write(target,code);
      await index.writePaths(new Map([[file,code]]));
      const cfg=join(out,"tsconfig.json"),main=join(out,"main.ts");
      await Bun.write(main,`import {empty,blank,create,update,view,len,reverse,read,clear,take,owned} from "./src/caller";
if(blank().length||blank()===blank())throw Error("SmallVec.default");
const v=create(1);
console.log(len(v),update(v),view(v).join(","));
reverse(v);
console.log(view(v).join(","),read(v));
const other=take(owned(v));
console.log(view(other).join(","));
clear(other);
console.log(read(other),len(empty<number>()));
`);
      expect(auditProbe(dir,target,cfg).causes).toBe(0);
      const {probe,causes,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const command of [[process.execPath,main],[probe]]){
        const run=Bun.spawnSync(command,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe("3 7 6,9,8\n8,9,6 6\n8,9\nnull 0\n");
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},45000);
test("SmallVec backing, signature and borrow mismatches are rejected",()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-smallvec-invalid-"));
  try{
    const prefix="use smallvec::SmallVec as Bag;";
    const push=prefix+"pub fn add(v:&mut Bag<[i32;2]>){v.push(4);}";
    for(const input of [
      push.replace("&mut Bag","&Bag"),
      push.replace("[i32;2]","i32"),
      push.replace("[i32;2]","&[i32;2]"),
      push.replace("push(4)","push(true)"),
      push.replace("push(4)","push()"),
      push.replace("push(4)","reserve(5)"),
      prefix+"pub fn convert(v:Bag<[i32;2]>)->Bag<[i32;3]>{v}",
      prefix+"pub fn take(v:&Bag<[i32;2]>)->Vec<i32>{v.into_vec()}",
      prefix+"pub fn size(v:&Bag<[i32;2]>)->usize{v.capacity()}",
      prefix+"pub fn new()->Bag<[u32;4]>{Bag::<[u32;3]>::new()}",
    ])expect(setup(dir,input).emit,input).toThrow(SyntaxError);
    for(const model of [
      library.replace("M:usize","M:u8"),
      library.replace("usize {M}","usize {2}"),
      library.replace("type Item=E","type Item=u8"),
      library.replace("elem:B::Item","elem:u64"),
      library.replace("pub fn push","fn push"),
      library.replace("fn push(&mut self","fn push(&self"),
    ])expect(setup(dir,push,"arm64",model).emit).toThrow(SyntaxError);
    const wrong=push.replace("smallvec::","foreign::");
    expect(setup(dir,wrong,"arm64",library,"foreign").emit).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test("projected fields retain the concrete inline array length",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-smallvec-projection-"));
  try{
    const input="use crate::data::Inputs;pub fn size(v:&Inputs)->usize{v.rows.len()}";
    const {index,out,file,target,emit}=setup(dir,input);
    const code=emit();
    await Bun.write(target,code);
    await index.writePaths(new Map([[file,code]]));
    const contract=await Bun.file(join(out,"src/@caller.d.ts")).text();
    expect(contract).toContain('rows: import("@rc2ts/collections").SmallVec<[u32, 4]>');
    expect(auditProbe(dir,target,join(out,"tsconfig.json")).causes).toBe(0);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

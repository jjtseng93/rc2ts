import {test,expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyModule} from "../src/body-emitter";
import {moduleIndex} from "../src/modules";
import {hostCfg,rustTokens} from "../src/rust";
import {collectionLibrary,hashPackage} from "./hash-package";
import {auditProbe,buildProbe} from "./native-audit";

// Only the signatures under test are needed in the isolated dependency.
// RC2TS_REGISTRY selects the unmodified pinned package instead.
async function indexPackage(dir:string){
  const pkg=join(Bun.env.RC2TS_REGISTRY??dir,"indexmap-2.14.2");
  if(Bun.env.RC2TS_REGISTRY)return pkg;
  await Bun.write(join(pkg,"Cargo.toml"),'[package]\nname="indexmap"\nversion="2.14.2"\nedition="2021"');
  await Bun.write(join(pkg,"src/lib.rs"),"pub mod map; pub mod set; pub use map::IndexMap;pub use set::IndexSet;");
  for(const map of [true,false]){
    const id=map?"IndexMap":"IndexSet",p=map?"K,V":"T",ty=id+"<"+p+",S>";
    await Bun.write(join(pkg,"src",map?"map.rs":"set.rs"),`
pub struct ${id}<${p},S=RandomState>{${map?"core:Core<K,V>,hash_builder:S":"map:IndexMap<T,(),S>"}}
impl<${p},S> ${ty} {
    pub const fn with_hasher(hash_builder:S)->Self{${map?"IndexMap{core:Core::new(),hash_builder,}":"IndexSet{map:IndexMap::with_hasher(hash_builder),}"}}
    pub fn hasher(&self)->&S{todo!()}
    pub fn len(&self)->usize{todo!()}
    pub fn is_empty(&self)->bool{todo!()}
    pub fn clear(&mut self){todo!()}
    pub fn iter(&self)->Iter<'_,${p}>{todo!()}
    pub fn get_index(&self,index:usize)->Option<${map?"(&K,&V)":"&T"}>{todo!()}
    ${map?`pub fn insert(&mut self,key:K,value:V)->Option<V>{todo!()}
    pub fn contains_key<Q>(&self,key:&Q)->bool{todo!()}
    pub fn shift_remove<Q>(&mut self,key:&Q)->Option<V>{todo!()}
    pub fn entry(&mut self,key:K)->Entry<'_,K,V>{todo!()}
    pub fn get<Q>(&self,key:&Q)->Option<&V>{todo!()}
    pub fn keys(&self)->Keys<'_,K,V>{todo!()}
    pub fn values(&self)->Values<'_,K,V>{todo!()}`:
    `pub fn insert(&mut self,value:T)->bool{todo!()}
    pub fn insert_full(&mut self,value:T)->(usize,bool){todo!()}
    pub fn contains<Q>(&self,value:&Q)->bool{todo!()}
    pub fn shift_remove<Q>(&mut self,value:&Q)->bool{todo!()}`}
}
impl<${p},S> FromIterator<${map?"(K,V)":"T"}> for ${ty}{}
impl<${p},S> Default for ${ty} where S:Default,{fn default()->Self{todo!()}}`);
  }
  return pkg;
}

const aliases=`use indexmap::{IndexMap as Order,IndexSet};
use rustc_hash::FxBuildHasher as Seed;
pub type Cache<A,B> = Order<A,B,Seed>;
pub type Items<X> = IndexSet<X,Seed>;`;
const src=`use crate::types::{Cache as Table,Items};
use rustc_hash::FxBuildHasher as Builder;
pub fn create()->Table<String,u32>{Table::default()}
pub fn make_set()->Items<u32>{Items::with_hasher(Builder)}
pub fn insert(t:&mut Table<String,u32>,k:String,v:u32)->Option<u32>{t.insert(k,v)}
pub fn update(t:&mut Table<String,u32>,k:String,v:u32){*t.entry(k).or_default()+=v;}
pub fn remove(t:&mut Table<String,u32>,k:&str)->Option<u32>{t.shift_remove(k)}
pub fn get(t:&Table<String,u32>,i:usize)->Option<(&String,&u32)>{t.get_index(i)}
pub fn add(t:&mut Items<u32>,v:u32)->bool{t.insert(v)}
pub fn add_full(t:&mut Items<u32>,v:u32)->(usize,bool){t.insert_full(v)}
pub fn erase(t:&mut Items<u32>,v:u32)->bool{t.shift_remove(&v)}
pub fn nth(t:&Items<u32>,i:usize)->Option<&u32>{t.get_index(i)}
pub fn from(values:Vec<u32>)->Items<u32>{values.into_iter().collect()}
pub fn seed(t:&Table<String,u32>)->&Builder{t.hasher()}`;
async function prepare(dir:string){
  const base=join(dir,"sample"),file=join(base,"src/site.rs");
  await Bun.write(join(base,"Cargo.toml"),'[package]\nname="sample"\nedition="2024"\n[dependencies]\nrustc-hash="2.1.4"\nindexmap="2.14.2"\n');
  await Bun.write(join(base,"src/lib.rs"),'mod types;pub mod site;');
  const deps=[await hashPackage(dir),await indexPackage(dir)],lib=await collectionLibrary(dir);
  return async(arch:string,decl=aliases,s=src)=>{
    await Bun.write(join(base,"src/types.rs"),decl);
    await Bun.write(file,s);
    const out=join(dir,arch),index=moduleIndex(base,out,hostCfg(arch,"linux"),new Map(),lib,deps);
    const target=index.target(file),r=index.resolver(file,target,()=>undefined,true);
    return {file,out,index,target,emit:()=>bodyModule(rustTokens(s,true),r.recordIndex!(),r)};
  };
}

test("renamed indexmap aliases select the original hasher and maintain index order",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-indexed-alias-"));
  try{
    const sample=await prepare(dir);
    for(const arch of ["arm64","x64"]){
      const {file,index,out,target,emit}=await sample(arch);
      const code=emit();
      expect(code).toContain("FxIndexMap as Table");
      expect(code).toContain("FxIndexSet as Items");
      expect(code).toContain("t.shift_remove(k)");
      expect(code).toContain("t.get_index(i)");
      await Bun.write(target,code);
      await index.writePaths(new Map([[file,code]]));
      const main=join(out,"entry.ts"),cfg=join(out,"tsconfig.json");
      await Bun.write(main,`import {create,make_set,insert,remove,get,add,add_full,erase,nth,from,seed,update} from "./src/site";
const m=create(),s=make_set();
for(const k of ["甲","🦀","乙","中文"]){insert(m,k,m.len());}
console.log(insert(m,"甲",5),remove(m,"🦀"),remove(m,"🦀"),seed(m)===m.hasher());
console.log(JSON.stringify([get(m,0),get(m,1),get(m,2),get(m,3)]));
update(m,"乙",1);update(m,"🦀",7);
console.log(JSON.stringify([get(m,1),get(m,3)]));
for(const n of [9,0,7,8,7])add(s,n);
console.log(add(s,9),erase(s,0),erase(s,0),nth(s,1),nth(s,2),nth(s,3));
console.log(nth(from([4,2,4,0]),2));
const a=from([0,3,1,7,3]);
if(JSON.stringify([add_full(a,1),add_full(a,5),add_full(a,5)])!=="[[2,false],[4,true],[4,false]]")throw Error("positions");
if(!erase(a,0)||nth(a,1)!==1||add_full(a,5)[0]!==3||add_full(a,0)[0]!==4)throw Error("removed ordinal");
a.clear();
if(add_full(a,7)[0]!==0||nth(a,1)!==null||!add(a,9)||nth(a,1)!==9)throw Error("mixed insert");`);
      expect(auditProbe(dir,target,cfg).causes).toBe(0);
      const {probe,causes,log}=buildProbe(dir,main,cfg);
      expect(causes,log).toBe(0);
      for(const cmd of [[process.execPath,main],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(run.stdout.toString()).toBe('0 1 null true\n[["甲",5],["乙",2],["中文",3],null]\n[["乙",3],["🦀",7]]\nfalse true false 7 8 null\n0\n');
      }
    }
    for(const decl of [
      aliases.replace("Order<A,B","Order<B,A"),
      aliases.replace("Seed>;","u32>;"),
      aliases.replace("indexmap::","missing::"),
      aliases.replace("IndexMap as Order","IndexSet as Order"),
      aliases.replace("FxBuildHasher as Seed","FxHasher as Seed"),
      aliases.replace("A,B>","A: Clone,B>"),
    ])expect((await sample("arm64",decl)).emit,decl).toThrow(SyntaxError);
    for(const bad of [
      src.replace("t.shift_remove(k)","t.remove(k)"),
      src.replace("t.insert_full(v)","t.insert_full(v,v)"),
      src.replace("fn add_full(t:&mut Items","fn add_full(t:&Items"),
      src.replace("t.shift_remove(k)","t.swap_remove(k)"),
      src.replace("i:usize","i:u32"),
      src.replaceAll("Items<u32>","Items<f32>"),
      src.replaceAll("t:&mut Table","t:&Table"),
      src.replace("Table::default()","Table::new()"),
    ])expect((await sample("arm64",aliases,bad)).emit,bad).toThrow(SyntaxError);
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("ordinal lookups keep the first representative and follow mixed insert and removal",async()=>{
  const {FxIndexSet}=await import("../src/host-hash");
  const set=FxIndexSet.default<{id:number,text:string}>();
  const first={id:1,text:"甲"},next={id:2,text:"乙"};
  set.insert(first,1);
  expect(set.insert_full(next,2)).toEqual([1,true]);
  expect(set.insert_full({id:1,text:"🦀"},1)).toEqual([0,false]);
  expect(set.get_index(0)).toBe(first);
  set.shift_remove(first,1);
  expect(set.get_index(0)).toBe(next);
  expect(set.insert_full(first,1)).toEqual([1,true]);
  expect(set.get_index(-1)).toBeNull();
  expect(set.get_index(0.5)).toBeNull();
  expect(()=>set.insert_full(first)).toThrow("inconsistent set key representation");
  set.clear();
  expect(set.insert_full(first)).toEqual([0,true]);
  expect(set.insert_full(next)).toEqual([1,true]);
  set.retain2(v=>v===next);
  expect(set.get_index(0)).toBe(next);
  expect(set.get_index(1)).toBeNull();
  expect(set.insert_full(next)).toEqual([0,false]);
});

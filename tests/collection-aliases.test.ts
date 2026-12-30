import {test,expect} from "bun:test";
import {mkdtempSync,readFileSync,realpathSync,rmSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {FxHasher} from "../src/host-hash";
import {collectionAliases} from "../src/collection-aliases";
import {moduleIndex} from "../src/modules";
import {expandImports,importRules} from "../src/macro-imports";
import {fixedTranscriber} from "../src/macro-transcribers";
import {groupEnd,hostCfg,rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {translate} from "../src/translate";
import {auditProbe,buildProbe} from "./native-audit";

const root=realpathSync(resolve(import.meta.dir,"../compiler"));
const file=join(root,"rustc_data_structures/src/fx.rs"),source=readFileSync(file,"utf8");

// Header fixtures for the resolver when no local registry is configured.
// The executable uses the TypeScript host bindings in both runs.
async function dependencies(dir:string){
  const dep=(name:string)=>join(Bun.env.RC2TS_REGISTRY??dir,name);
  const hash=dep("rustc-hash-2.1.4"),index=dep("indexmap-2.14.2");
  if(!Bun.env.RC2TS_REGISTRY){
    await Bun.write(join(hash,"Cargo.toml"),'[package]\nname="rustc-hash"\nversion="2.1.4"\nedition="2021"\n');
    await Bun.write(join(hash,"src/lib.rs"),`use std::collections::{HashMap,HashSet};
use core::hash::{BuildHasher,Hasher};
pub type FxHashMap<K,V>=HashMap<K,V,FxBuildHasher>;
pub type FxHashSet<V>=HashSet<V,FxBuildHasher>;
pub struct FxBuildHasher;
pub struct FxHasher { hash:usize, }
const K:usize=0xf1357aea2e62a9c5;
const SEED1:u64=0x243f6a8885a308d3;
const SEED2:u64=0x13198a2e03707344;
const PREVENT_TRIVIAL_ZERO_COLLAPSE:u64=0xa4093822299f31d0;
impl FxHasher {
  fn add_to_hash(&mut self,i:usize){self.hash=self.hash.wrapping_add(i).wrapping_mul(K);}
}
impl Hasher for FxHasher {
  fn write(&mut self,bytes:&[u8]){self.write_u64(hash_bytes(bytes));}
  fn finish(&self)->u64{let hash=self.hash.rotate_left(26);hash as u64}
}
impl BuildHasher for FxBuildHasher{type Hasher=FxHasher;fn build_hasher(&self)->FxHasher{FxHasher::default()}}`);
    await Bun.write(join(index,"Cargo.toml"),'[package]\nname="indexmap"\nversion="2.14.2"\nedition="2021"\n');
    const src=join(index,"src");
    await Bun.write(join(src,"lib.rs"),"pub mod map;pub mod set;mod inner;pub use map::IndexMap;pub use set::IndexSet;");
    await Bun.write(join(src,"map.rs"),`mod entry;
pub use entry::Entry;
pub use crate::inner::entry::OccupiedEntry;
pub struct IndexMap<K,V,S=RandomState>{core:Core<K,V>,hash_builder:S}
impl<K,V,S> IndexMap<K,V,S>{pub const fn with_hasher(hash_builder:S)->Self{IndexMap{core:Core::new(),hash_builder,}}}`);
    await Bun.write(join(src,"map/entry.rs"),
      "pub enum Entry<'a,K,V>{Occupied(OccupiedEntry<'a,K,V>),Vacant(VacantEntry<'a,K,V>),}");
    await Bun.write(join(src,"inner.rs"),"pub mod entry;");
    await Bun.write(join(src,"inner/entry.rs"),"pub struct OccupiedEntry<'a,K,V>{map:&'a mut Core<K,V>,index:usize}");
    await Bun.write(join(src,"set.rs"),`mod mutable;
pub use mutable::MutableValues;
pub struct IndexSet<T,S=RandomState>{map:IndexMap<T,(),S>}
impl<T,S> IndexSet<T,S>{pub const fn with_hasher(hash_builder:S)->Self{IndexSet{map:IndexMap::with_hasher(hash_builder),}}}`);
    await Bun.write(join(src,"set/mutable.rs"),`pub trait MutableValues:Sealed{type Value;
        fn get_full_mut2<Q>(&mut self,value:&Q)->Option<(usize,&mut Self::Value)>;
        fn get_index_mut2(&mut self,index:usize)->Option<&mut Self::Value>;
        fn retain2<F>(&mut self,keep:F);}`);
  }
  return [hash,index];
}

test("64-bit FxHasher uses the selected integer widths, byte windows and independent state",()=>{
  // Constants from the upstream rustc-hash wide-multiply test vectors.
  const vectors:[number[],bigint][]=[
    [[],13552182361643986041n],[[0],13552182361643986040n],
    [[0,0,0,0,0,0],13552182361643986047n],[[1],10580924555875936714n],
    [[2],6965475327902951178n],[[117,119,117],17880280339105047313n],
    [[...Buffer.from("These are some bytes for testing rustc_hash.")],3973471250924914435n],
  ];
  for(const [bytes,wide] of vectors){
    const a=FxHasher.default(),b=FxHasher.default();
    a.write(bytes);b.write_u64(wide);
    expect(a.finish()).toBe(b.finish());
  }
  const h=FxHasher.default();
  h.write_u128((1n<<128n)-1n);
  expect(h.finish()).toBe(11702830760530184999n);
  const copy=h.clone();copy.write_i8(-3);
  expect(copy.finish()).not.toBe(h.finish());
  expect(()=>FxHasher.with_seed(Number.MAX_SAFE_INTEGER+1)).toThrow();
  const seeded=FxHasher.with_seed(1),one=FxHasher.default();
  seeded.write_u64(0n);one.write_u8(1);
  expect(seeded.finish()).toBe(one.finish());
  const a=FxHasher.default(),b=FxHasher.default();
  a.write_str("語🦀");b.write(Buffer.from("語🦀"));b.write_u8(255);
  expect(a.finish()).toBe(b.finish());
});

const runner=`
import fx, {FxBuildHasher,FxHasher,define_id_collections,define_stable_id_collections} from "./rustc_data_structures/src/fx";
const m=fx.fx_hash_map<string,number>(),s=fx.fx_hash_set<number>(),m2=fx.fx_index_map<string,number>(),s2=fx.fx_index_set<number>();
if(!m.is_empty()||m.hasher()!==FxBuildHasher||m2.hasher()!==FxBuildHasher||s.hasher()!==FxBuildHasher||s2.hasher()!==FxBuildHasher)throw Error("new builder");
m.insert("abc",0);m2.insert("xy",1);m2.insert("a",6);s.insert(1);s2.insert(3);s2.insert(2);
if(m.insert("abc",24)?.value!==0||m.get("abc")?.value!==24||fx.fx_hash_map<string,number>().len()!==0||
   m2.get_index(0)?.[0]!=="xy"||m2.get_index(1)?.[1]!==6||s.insert(1)||!s.contains(1)||s2.get_index_mut2(0)!==3||
   s2.get_full_mut2(2)?.[0]!==1)throw Error("values");
s2.retain2(x=>x!==3);
if(s2.len()!==1||s2.contains(3))throw Error("retain");
const hash=m.hasher().build_hasher();
hash.write_u64(1n);
if(hash.finish()!==12157901119326311915n)throw Error("word");
const actual=FxHasher.default(),expected=FxHasher.default();
actual.write(Buffer.from("These are some bytes for testing rustc_hash."));expected.write_u64(3973471250924914435n);
if(actual.finish()!==expected.finish())throw Error("bytes");
console.log(define_id_collections("types","Rows","SetOf","Slot","Pair<A, B>"));
console.log(define_stable_id_collections("types","Order","Values","Item","&'a Key"));
`;

test("a public alias module retains the exported macros and constructs fresh native collections",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-collection-aliases-"));
  try{
    const deps=await dependencies(dir),raw=rustTokens(source);
    const lib=join(dir,"library");
    await Bun.write(join(lib,"core/Cargo.toml"),'[package]\nname="core"\nedition="2024"');
    await Bun.write(join(lib,"core/src/lib.rs"),"");
    await Bun.write(join(lib,"std/Cargo.toml"),'[package]\nname="std"\nedition="2024"\n[dependencies]\ncore={path="../core"}');
    await Bun.write(join(lib,"std/src/lib.rs"),`pub mod collections {
      mod hash { pub mod map { pub enum Entry<'a, K, V> { Occupied(&'a K), Vacant(V) } } }
      pub use hash::map as hash_map;
    }`);
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch),flags=hostCfg(arch,"linux");
      const idx=moduleIndex(root,out,flags,new Map(),lib,deps);
      const dest=idx.target(file),resolver=idx.resolver(file,dest,()=>undefined,true);
      const ts=translate(source,dest,resolver);
      expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
      expect(ts).toContain("export type IndexOccupiedEntry<$a, K, V>");
      expect(ts).toContain("export { $default as default }");
      await Bun.write(dest,ts);
      // A consumer requests a type projection even after an identically
      // named runtime factory is exported by the defining module.
      const user=join(root,"rustc_middle/src/middle/resolve.rs");
      const ctx=idx.resolver(user,idx.target(user),dep=>dep===file?ts:undefined,true).recordIndex!();
      expect(ctx.typeImport(ctx.scope,["rustc_data_structures","fx","FxIndexMap"])).toBe("types/rustc_data_structures/fx");
      const projection=ctx.provide(resolver.recordIndex!().scope,"FxIndexMap",
        'export { SymbolIndexMap as FxIndexMap } from "@rc2ts/compat";\n',"rustc_data_structures::fx::@FxIndexMap");
      await idx.writePaths(new Map([[file,ts],[user,'import { FxIndexMap } from "' +projection+'";']]));
      const entry=join(out,"test.ts"),config=join(out,"tsconfig.json");
      const paths=(await Bun.file(config).json()).compilerOptions.paths;
      expect(paths[projection]).toEqual(["./rustc_data_structures/src/fx.FxIndexMap.ts"]);
      expect(paths["rustc_data_structures::fx::FxIndexMap"]).toEqual(["./rustc_data_structures/src/fx.ts"]);
      await Bun.write(entry,runner);
      expect(auditProbe(dir,dest,config).causes).toBe(0);
      const {probe,causes,log}=buildProbe(dir,entry,config);
      expect(causes,log).toBe(0);
      const expected:string[]=[];
      for(const [name,args] of [["define_id_collections","Rows, SetOf, Slot, Pair<A,B>"],
        ["define_stable_id_collections","Order, Values, Item, &'a Key"]]){
        const i=raw.indexOf(name)+1;
        const rules=importRules(raw.slice(i+1,groupEnd(raw,i)-1),true);
        expected.push(...expandImports(rules,rustTokens(args),"types")!);
      }
      for(const cmd of [[process.execPath,"--tsconfig-override="+config,entry],[probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.exitCode,run.stderr.toString()).toBe(0);
        expect(rustTokens(run.stdout.toString())).toEqual(expected);
      }
      const generate=(s:string,f=flags)=>collectionAliases(s,rustTokens(s,true),resolver.recordIndex,f);
      const renamed=source.replaceAll("FxIndexMap","Ordered").replaceAll("FxIndexSet","OrderedKeys");
      expect(generate(renamed)).toContain("return Ordered.with_hasher(FxBuildHasher)");
      for(const [a,b] of [["pub const fn","pub unsafe fn"],["pub type StdEntry","pub type Bad<'a,K,V>=std::cell::Cell<K>;pub type StdEntry"],
        ["indexmap::IndexSet","indexmap::IndexMap"],["FxHashSet::with_hasher","FxHashMap::with_hasher"],
        ["use super::","use crate::"],["FxHashMap::with_hasher(FxBuildHasher)","FxHashMap::with_hasher(other)"],
        ["$key:ty","$key:expr"],["#[macro_export]","#[cfg(test)]"],["pub mod default","fn active() { unsupported!(); } pub mod default"]])
        expect(generate(source.replace(a,b)),a).toBeUndefined();
      expect(generate(source,new Set(["target_pointer_width=32"]))).toBeUndefined();
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120_000);

test("fixed transcribers preserve literal text and reject duplicate and unbound captures",()=>{
  const rule='#[macro_export] macro_rules! alias { ($id:ident,$t:ty) => { pub type $id = $crate::Pair<$t>; const NAME:&str="$id"; }; }';
  expect(fixedTranscriber(rule,rustTokens(rule)).join("\n")).toContain('const NAME:&str="$id"');
  for(const text of [rule.replace("$t:ty","$id:ty"),rule.replace("<$t>","<$bad>"),rule.replace("$t:ty","$t:expr")])
    expect(()=>fixedTranscriber(text,rustTokens(text))).toThrow();
});

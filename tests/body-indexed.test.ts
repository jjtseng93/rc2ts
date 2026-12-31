import {expect,test} from "bun:test";
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {standardLibrary} from "./body-standard-fixture";
import {moduleIndex} from "../src/modules";
import {bodyModule} from "../src/body-emitter";
import {hostCfg,rustTokens} from "../src/rust";
import {auditProbe,buildProbe} from "./native-audit";

const source=`
use std::ops::Range;
pub fn interval(lo:RowId,hi:RowId)->Range<RowId>{lo..hi}
pub fn take_last(keys:&mut Range<RowId>)->Option<RowId>{keys.next_back()}
pub fn includes(keys:&Range<RowId>,i:RowId)->bool{keys.contains(&i)}
use rustc_index::{Idx,IndexVec as Rows,IndexSlice};
use crate::keys::{RowId,OwnerId,Shelf,Slot,Foreign,FIRST_ROW as ORIGIN,LAST_SLOT};
pub fn origin()->RowId { ORIGIN }
pub fn choose_second(rows:&Rows<RowId,usize>)->usize { rows[crate::keys::NEXT_ROW] }
pub fn is_last(a:Slot)->bool { a==LAST_SLOT }
pub fn retain_custom(v:Rows<Foreign,usize>)->Rows<Foreign,usize> { v }
use crate as own;
pub fn use_own(a:own::keys::Slot)->usize { a.adjust(3) }
pub fn zero(a:Slot)->bool { Slot::ZERO==a }
pub fn maximum(a:Slot)->bool { a==Slot::MAX }
pub fn same_slot(a:Slot,b:Slot)->bool { a==b }
pub fn custom(slot:Slot,n:usize)->usize { slot.adjust(n) }
pub fn by_slot(rows:&Rows<Slot,usize>,slot:Slot)->usize { rows[slot] }
pub fn last(rows:&Rows<RowId,usize>)->Option<&usize> { rows.raw.last() }
pub fn read(rows:&Rows<RowId,usize>,key:RowId)->usize { rows[key] }
pub fn projected(s:&Shelf,key:RowId)->usize { s.values[key] }
pub fn owner(rows:&IndexSlice<OwnerId,u32>,key:OwnerId)->u32 { rows[key] }
pub fn store(rows:&mut Rows<RowId,usize>,key:RowId,n:usize) { rows[key]=n; }
pub fn lookup<I:Idx>(rows:&Rows<I,usize>,key:I)->usize { rows[key] }
pub fn ordinal<I:Idx>(key:I)->usize { key.index() }
pub fn primitive(rows:&Rows<u32,usize>,key:u32)->usize { rows[key] }
pub fn create(n:usize)->RowId { RowId::from_usize(n) }
pub fn compare(a:RowId,b:RowId)->bool { a==b || a<b }
pub fn as_slice(rows:&Rows<RowId,usize>)->&IndexSlice<RowId,usize> { rows.as_slice() }
pub fn coerce(rows:&Rows<RowId,usize>)->&IndexSlice<RowId,usize> { rows }
pub fn modify(rows:&mut Rows<RowId,usize>,key:RowId,n:usize) { rows.as_mut_slice()[key]=n; }
pub fn wrap(v:Vec<usize>)->Rows<RowId,usize> { Rows::from_raw(v) }
pub fn append(rows:&mut Rows<RowId,usize>,n:usize)->RowId { rows.push(n) }
pub fn appended(rows:&mut Rows<RowId,usize>,n:usize)->usize {
    let key=rows.push(n);
    read(rows,key)
}
pub fn empty()->Rows<RowId,u32> { Rows::new() }
pub fn typed()->RowId { let mut rows:Rows<RowId,u32>=Rows::new(); rows.push(3) }
pub fn next(rows:&Rows<RowId,usize>)->RowId { rows.next_index() }
pub fn dimensions(rows:&Rows<RowId,usize>)->usize { rows.len() }
pub fn count(rows:&Rows<RowId,usize>)->usize { rows.iter().count() }
pub fn ids(rows:&Rows<RowId,usize>)->impl DoubleEndedIterator<Item=RowId>+ExactSizeIterator { rows.indices() }
pub fn named(rows:&IndexSlice<RowId,usize>)->impl DoubleEndedIterator<Item=(RowId,&usize)>+ExactSizeIterator { rows.iter_enumerated() }
pub fn maybe(rows:&Rows<RowId,usize>,key:RowId)->Option<&usize> { rows.get(key) }
pub fn select(rows:&Rows<RowId,usize>,n:usize)->usize { rows[RowId::from_usize(n)] }
`;
const entry=`
import {interval,take_last,includes} from "./run";
import {origin,choose_second,is_last,use_own,zero,maximum,same_slot,custom,by_slot,last,read,projected,owner,store,lookup,ordinal,primitive,create,compare,as_slice,coerce,
  modify,wrap,append,appended,empty,typed,next,dimensions,count,maybe,select,ids,named} from "./run";
import {RowId} from "dep:sample/keys/RowId";
import {OwnerId} from "dep:sample/keys/OwnerId";
const rows=wrap([19,27,41]),a=create(0),b=create(1),c=create(2);
const range=interval(a,c);
if(!includes(range,b)||includes(range,c)||take_last(range)!==b||includes(range,b)||
   range.end!==b||take_last(range)!==a||take_last(range)!==null)throw Error("ordinal range");
class Slot {
  constructor(readonly ordinal:number){}
  index(){return this.ordinal;}
  adjust(n:number){return this.ordinal+n;}
}
const slot=new Slot(1);
if(origin()!==a||choose_second(rows)!==27||is_last(slot)||!is_last(new Slot(0xffff_ff00)))throw Error("constant aliases");
if(use_own(slot)!==4||!zero(new Slot(0))||zero(slot)||maximum(slot)||!maximum(new Slot(0xffff_ff00)))throw Error("constants");
if(!same_slot(slot,new Slot(1))||same_slot(slot,new Slot(2)))throw Error("key equality");
if(custom(slot,9)!==10||by_slot([8,17],slot)!==17||last(rows)!==41)throw Error("nominal key");
const keys=ids(rows),pairs=named(rows);
if(keys.next()!==a||keys.next_back()!==c||keys.len()!==1||keys.next()!==b||keys.next()!==null)
  throw Error("indices");
if(pairs.len()!==3||pairs.next()![1]!==19||pairs.next_back()![0]!==c)throw Error("pair");
if(!compare(a,a)||!compare(a,b)||compare(c,b))throw Error("compare");
if(read(rows,b)!==27||primitive([7],0)!==7||lookup(rows,c)!==41||ordinal(b)!==1)throw Error("read");
store(rows,b,37);
const later=pairs.next()!;
if(later[0]!==b||later[1]!==37||pairs.next()!==null)throw Error("stale pair");
if(ids(empty()).next()!==null||named(empty()).next_back()!==null)throw Error("empty indices");
if(maybe(rows,b)!==37||maybe(rows,create(10))!==null||select(rows,1)!==37)throw Error("get");
if(as_slice(rows)!==rows||coerce(rows)!==rows||owner([1,2],OwnerId.from_usize(1))!==2)throw Error("slice");
modify(rows,a,13);
if(projected({values:rows},a)!==13)throw Error("mutated slice");
if(empty().length!==0||typed()!==0||append(rows,61)!==3||dimensions(rows)!==4||next(rows)!==4||count(rows)!==4)
  throw Error("append");
if(appended(rows,89)!==89)throw Error("returned key");
let caught=0;
try{read(rows,create(5))}catch{caught++}
try{store(rows,create(5),91)}catch{caught++}
try{create(0xffff_ffff)}catch{caught++}
if(RowId.ZERO!==a||RowId.MAX!==65535||create(65535)!==RowId.MAX)throw Error("narrow range");
if(OwnerId.from_u32(0x8000_0000)!==0x8000_0000||OwnerId.MAX!==0xffff_ff00)throw Error("unsigned range");
try{RowId.from_u32(65536)}catch{caught++}
const tooLong=wrap(new Array<number>(65536).fill(0));
try{ids(tooLong)}catch{caught++}
try{named(tooLong)}catch{caught++}
if(caught!==6||rows.length!==5||rows[1]!==37||rows[3]!==61)throw Error("bounds");
`;

function fixture(base:string,changed=false){
  const root=join(import.meta.dir,"../compiler");
  const put=(file:string,text:string)=>writeFileSync(join(base,file),text);
  for(const crate of ["rustc_index","rustc_index_macros","sample"])
    mkdirSync(join(base,crate,"src"),{recursive:true});
  for(const file of ["rustc_index/Cargo.toml","rustc_index/src/idx.rs","rustc_index/src/vec.rs",
      "rustc_index/src/slice.rs","rustc_index_macros/Cargo.toml","rustc_index_macros/src/lib.rs",
      "rustc_index_macros/src/newtype.rs"]){
    const text=readFileSync(join(root,file),"utf8");
    put(file,changed&&file==="rustc_index/src/slice.rs"?
      text.replace("&self.raw[index.into_slice_idx()]","&self.raw[0]"):text);
  }
  put("rustc_index/src/lib.rs",`
    mod idx; mod slice; mod vec;
    pub use idx::{Idx,IntoSliceIdx}; pub use slice::IndexSlice; pub use vec::IndexVec;
    pub use rustc_index_macros::newtype_index;`);
  put("sample/Cargo.toml",`[package]
name="sample"
edition="2024"
[dependencies]
rustc_index={path="../rustc_index"}
`);
  put("sample/src/lib.rs","pub mod keys; pub mod run;");
  put("sample/src/keys.rs",`
    rustc_index::newtype_index!{#[orderable] #[max = 0x0000_FFFF] pub struct RowId {const NEXT_ROW=1;}}
    pub const FIRST_ROW:RowId=RowId::ZERO;
    const PRIVATE_ROW:RowId=RowId::ZERO;
    pub const LAST_SLOT:Slot=Slot::MAX;
    rustc_index::newtype_index!{pub struct OwnerId {}}
    rustc_index::newtype_index!{pub struct Slot {}}
    impl Slot {pub fn adjust(self,n:usize)->usize { self.as_usize()+n }}
    #[derive(Clone,Copy,PartialEq,Eq,Debug,Hash)] pub struct Foreign(pub u32);
    impl rustc_index::Idx for Foreign {
      fn new(idx:usize)->Self { Self(u32::try_from(idx).unwrap()) }
      fn index(self)->usize { self.0 as usize }
    }
    pub struct Shelf {pub values:rustc_index::IndexVec<RowId,usize>}
  `);
  put("sample/src/run.rs",source);
  return join(base,"sample/src/run.rs");
}

test("verified rustc_index projections, key identity, mutable slices and checked ordinals",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-index-"));
  try{
    const base=join(dir,"compiler"),file=fixture(base);
    const sys=await standardLibrary(dir,{modules:{
      ops:`pub mod index { pub trait Index {} pub trait IndexMut {} }
        pub mod deref { pub trait Deref {} pub trait DerefMut {} }
        pub use index::{Index,IndexMut}; pub use deref::{Deref,DerefMut};
        pub struct Range<I>{pub start:I,pub end:I,}`,
      slice:"pub mod index {pub trait SliceIndex {}} pub use index::SliceIndex;",
    }});
    let previous:string|undefined;
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch);
      const idx=moduleIndex(base,out,hostCfg(arch,"linux"),new Map(),sys);
      const target=idx.target(file),r=idx.resolver(file,target,()=>undefined,true);
      const emit=(s:string)=>bodyModule(rustTokens(s,true),r.recordIndex!(),r);
      const ts=emit(source);
      if(previous)expect(ts).toBe(previous);
      previous=ts;
      expect(ts).toContain("IndexVec as Rows");
      expect(ts).toContain("FIRST_ROW as ORIGIN");
      expect(ts).toContain("return ORIGIN;");
      expect(ts).toContain("index(rows, NEXT_ROW)");
      expect(ts).toContain("a.index() === LAST_SLOT");
      expect(ts).toContain("slot.adjust(n)");
      expect(ts).toContain("a.index() === b.index()");
      expect(ts).toContain("index(rows, slot.index())");
      expect(ts).toContain("Slot as $Slot");
      expect(ts).toContain("IndexVec as $IndexVec");
      expect(ts).toContain("$Slot.ZERO === a.index()");
      expect(ts).toContain("a.index() === $Slot.MAX");
      expect(ts).toContain("index(rows, key)");
      expect(ts).toContain("Iter.indices(rows, RowId.MAX_AS_U32)");
      expect(ts).toContain("Iter.iter_enumerated(rows, RowId.MAX_AS_U32)");
      expect(ts).toContain("setIndex(n, rows, key)");
      expect(ts).toContain("lookup<I extends Idx>");
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[file,ts]]));
      expect(readFileSync(join(out,"sample/src/@run.d.ts"),"utf8")).toContain("sample/keys/RowId");
      const config=join(out,"tsconfig.json"),main=join(out,"sample/src/main.ts");
      await Bun.write(main,entry);
      expect(auditProbe(dir,target,config).causes).toBe(0);
      const built=buildProbe(dir,main,config);
      expect(built.causes).toBe(0);
      for(const cmd of [[process.execPath,main],[built.probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.stderr.toString()).toBe("");
        expect(run.exitCode).toBe(0);
      }
      for(const bad of [
        "fn bad(keys:Range<RowId>)->usize{keys.len()}",
        "fn bad(a:OwnerId,b:OwnerId)->Range<OwnerId>{a..b}",
        "fn bad(a:RowId,b:OwnerId)->Range<RowId>{a..b}",
        "fn bad(v:&Rows<RowId,usize>)->impl Iterator<Item=OwnerId>{v.indices()}",
        "fn bad(v:&Rows<Slot,usize>)->impl Iterator<Item=Slot>{v.indices()}",
        "fn bad<I:Idx>(v:&Rows<I,usize>)->impl Iterator<Item=I>{v.indices()}",
        "fn bad(v:&Rows<RowId,usize>)->impl Iterator<Item=(RowId,&mut usize)>{v.iter_enumerated()}",
        "fn bad(v:&Rows<RowId,usize>,k:OwnerId)->usize{v[k]}",
        "fn bad(v:&Rows<RowId,usize>,k:usize)->usize{v[k]}",
        "fn bad(v:&Rows<u32,usize>,k:usize)->usize{v[k]}",
        "fn bad(v:&Rows<RowId,usize>,k:&RowId)->usize{v[k]}",
        "fn bad(v:&Rows<RowId,usize>,k:RowId){v[k]=0;}",
        "fn bad(v:&Rows<RowId,usize>){v.push(2);}",
        "fn bad(v:&Rows<RowId,usize>,k:OwnerId)->usize{lookup(v,k)}",
        "fn bad(v:&Rows<bool,u8>)->usize{v.len()}",
        "fn bad(a:Slot)->bool{a==RowId::MAX}",
        "fn bad(v:&Rows<Foreign,usize>,k:Foreign)->usize{v[k]}",
        "fn bad()->Slot{Slot::MAX}",
        "fn bad()->Slot{LAST_SLOT}",
        "fn bad()->OwnerId{ORIGIN}",
        "fn bad()->usize{LAST_SLOT.adjust(1)}",
        "fn bad(a:RowId)->bool{a==LAST_SLOT}",
        "fn bad()->RowId{NEXT_ROW}",
        "fn bad()->RowId{crate::keys::PRIVATE_ROW}",
        "fn bad(v:&Rows<RowId,usize>,k:Slot)->usize{v[k]}",
        "fn bad(v:&Rows<Slot,usize>,k:RowId)->usize{v[k]}",
        "fn bad(a:OwnerId,b:OwnerId)->bool{a<b}",
      ])expect(()=>emit(source+bad)).toThrow();
    }
    const slice=join(base,"rustc_index/src/slice.rs");
    const code=readFileSync(slice,"utf8");
    for(const [expression,changed] of [
      ["(0..self.len()).map(|n| I::new(n))","(0..self.len()).map(|n| I::new(0))"],
      ["(I::new(n), t)","(I::new(1), t)"]
    ]){
      writeFileSync(slice,code.replace(expression,changed));
      const idx=moduleIndex(base,join(dir,"remapped"),hostCfg(),new Map(),sys);
      const r=idx.resolver(file,idx.target(file),()=>undefined,true);
      expect(()=>bodyModule(rustTokens(source,true),r.recordIndex!(),r)).toThrow(/unverified index method/);
    }
    fixture(base,true);
    const idx=moduleIndex(base,join(dir,"invalid"),hostCfg(),new Map(),sys);
    const r=idx.resolver(file,idx.target(file),()=>undefined,true);
    expect(()=>bodyModule(rustTokens(source,true),r.recordIndex!(),r)).toThrow(/unsupported index implementation/);
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

test("verified index constants in typed slots preserve nominal key identity without object methods",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-index-input-"));
  try{
    const base=join(dir,"compiler"),file=fixture(base);
    const sys=await standardLibrary(dir);
    const uses="use crate::keys::{Slot as S,LAST_SLOT as END,RowId};\n";
    const fns=`
      pub fn last()->S { END }
      pub fn first()->S { S::ZERO }
      pub struct Holder {pub value:S}
      pub fn build()->Holder { Holder {value:END} }
      pub fn read(a:S)->usize { a.index() }
      pub fn matches(a:S)->bool { a==END }
    `;
    writeFileSync(file,uses+fns);
    for(const arch of ["arm64","x64"]){
      const out=join(dir,arch);
      const idx=moduleIndex(base,out,hostCfg(arch,"linux"),new Map(),sys);
      const target=idx.target(file),r=idx.resolver(file,target,()=>undefined,true);
      const emit=(s:string)=>bodyModule(rustTokens(uses+s,true),r.recordIndex!(),r);
      const ts=emit(fns);
      expect(ts).toContain("return END;");
      expect(ts).toContain("return $Slot.ZERO;");
      expect(ts).toContain("return a;");
      expect(ts).toContain("return a === END;");
      await Bun.write(target,ts);
      await idx.writePaths(new Map([[file,ts]]));
      expect(readFileSync(join(out,"sample/src/@run.d.ts"),"utf8")).toContain("sample/keys/Slot");
      const config=join(out,"tsconfig.json"),main=join(out,"sample/src/main.ts");
      await Bun.write(main,`
import {last,first,build,read,matches} from "./run";
if(read(first())!==0||read(last())===0||!matches(build().value)||matches(first()))throw Error("bad ordinal");
`);
      expect(auditProbe(dir,target,config).causes).toBe(0);
      const built=buildProbe(dir,main,config);
      expect(built.causes).toBe(0);
      for(const cmd of [[process.execPath,main],[built.probe]]){
        const run=Bun.spawnSync(cmd,{cwd:out});
        expect(run.stderr.toString()).toBe("");
        expect(run.exitCode).toBe(0);
      }
      for(const bad of [
        "fn bad(a:S)->usize{a.adjust(1)}",
        "fn bad()->RowId{END}",
        "fn bad()->S{RowId::MAX}",
        "fn bad()->usize{END.adjust(2)}",
      ]){
        expect(()=>emit(bad+fns)).toThrow();
        expect(()=>emit(fns+bad)).toThrow();
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},90000);

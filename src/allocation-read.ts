import {posix} from "node:path";
import {read,print} from "./choice-head";
import {indexFamily} from "./index-serialization-tests";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {itemEnd} from "./rust";
import {typeName} from "./record-fields";
import {need} from "./traversal-model";
import type {Directives} from "./use";
import {visitorSource} from "./visitor-source";

// A byte slice is read exactly once into a zero-filled target-width
// buffer. Both arms must read the entire slice. In that case read_exact
// cannot report a short read, and out-of-bounds slicing still panics.
function reader(row:Row){
  const a=read(row,`pub(crate) fn @method(mut @bytes:&[u8])->Result<@word,Error>{
    let mut @buf=[0u8;size_of::<@word>()];
    match MachineInfo::target_endianness(){
      Endian::Little=>{
        @bytes.read_exact(&mut @buf[..@bytes.len()])?;
        Ok(@word::from_le_bytes(@buf))
      }
      Endian::Big=>{
        @bytes.read_exact(&mut @buf[16-@bytes.len()..])?;
        Ok(@word::from_be_bytes(@buf))
      }
    }
  }`);
  need(["i128","u128"].includes(a.word[0])&&a.buf[0]!==a.bytes[0],"128-bit slice");
  const method=typeName(a.method[0]),word=a.word[0];
  return {method,word,code:print(a,`export function @method(@bytes:Read):Result<@word,Error>{
    let @buf=@bytes.zero(size_of(@word));
    switch(MachineInfo.target_endianness()){
        case Endian.Little:{
            @bytes.read_exact(@buf.to(@bytes.len()));
            return Ok(@word.from_le_bytes(@buf))
        }
        case Endian.Big:{
            @bytes.read_exact(@buf.from(16-@bytes.len()));
            return Ok(@word.from_be_bytes(@buf))
        }
    }
}
`)};
}

export function allocationGrammar(row:Row){
  const a=read(row,`
    #[derive(Debug,Clone,Eq,PartialEq,Serialize)]
    pub enum @allocation {
      Function(Instance),
      VTable(Ty,Option<Binder<ExistentialTraitRef>>),
      Static(StaticDef),
      Memory(Allocation),
      TypeId{ty:Ty},
    }
    impl From<@id> for @allocation{
      fn from(@value:@id)->Self{with(|@cx| @cx.global_alloc(@value))}
    }
    impl @allocation{
      pub fn @retrieve(&self)->Option<@id>{with(|@context| @context.vtable_allocation(self))}
    }
    #[derive(Clone,Copy,PartialEq,Eq,Debug,Hash)]
    pub struct @id(usize,ThreadLocalIndex);
    index_impl!(@id);
    @@@tail`);
  need(a.allocation[0]==="GlobalAlloc"&&a.id[0]==="AllocId"&&a.cx[0]!==a.value[0]&&
    a.retrieve[0]==="vtable_allocation","allocation bridge types");
  const readers:ReturnType<typeof reader>[]=[];
  for(let i=0;i<a.tail.length;){
    const end=itemEnd(a.tail,i);
    need(end>i,"reader boundary");
    const r=reader(a.tail.slice(i,end));
    need(!readers.some(f=>f.method===r.method),"distinct readers");
    readers.push(r);i=end;
  }
  need(new Set(readers.map(r=>r.word)).size===2,"complementary signed and unsigned readers");
  return {a,readers};
}

// Only data crosses the bridge. Derives are checked but are not a
// provider for arbitrary method calls. The only generated serializer
// here is the checked index_impl expansion shared by all consumers.
function inputs(ctx:RecordIndex,d:Directives){
  const s=ctx.scope,paths=new Set(["std::io::Read","serde::Serialize","crate::mir::mono::Instance",
    "crate::mir::mono::StaticDef","crate::target::Endian","crate::target::MachineInfo",
    ...["Allocation","Binder","ExistentialTraitRef","Ty","index_impl"].map(n=>"crate::ty::"+n),
    "crate::Error","crate::ThreadLocalIndex","crate::with"]);
  for(const u of d.uses)need(!u.vis&&!u.extern&&!u.glob&&u.local===u.path.at(-1)&&paths.delete(u.path.join("::")),"allocation import");
  need(!paths.size&&!d.modules.length&&s.find(["Read"])?.external==="alloc::io::read::Read"&&
    s.macro(["Serialize"])?.owner.id==="serde_derive"&&["Option","Result","Ok","From","size_of"].every(x=>s.prelude(x))&&
    ["i128","u128","usize","u8"].every(x=>s.primitive(x)),"allocation prelude");
  const root=s.find(["ThreadLocalIndex"])?.owner,api=s.find(["with"])?.owner;
  const target=s.find(["MachineInfo"])?.owner,ty=root?.child("ty"),decl=s.find(["Ty"])?.owner,mono=s.find(["Instance"])?.owner;
  need(root?.local&&ty?.local&&decl?.local&&mono?.local&&target?.local&&api?.local&&
    target===s.find(["Endian"])?.owner&&target.find(["with"])?.owner===api&&
    mono===s.find(["StaticDef"])?.owner&&["Binder","ExistentialTraitRef","Allocation"].every(n=>s.find([n])?.owner===decl)&&
    decl===s.macro(["index_impl"])?.owner,"allocation declarations");
  signature(target,"pub fn target_endianness()->Endian{with(|cx|cx.target_info().endian)}");
  signature(target,"pub enum Endian{Little,Big,}");
  signature(s.find(["Error"])?.owner,"pub struct Error(pub(crate) String);");
  signature(mono,"pub struct Instance{pub kind:InstanceKind,pub def:InstanceDef,}");
  signature(mono,"pub enum InstanceKind{Item,Intrinsic,LlvmIntrinsic,Virtual{idx:usize},Shim,}");
  signature(mono,"crate_def!{#[derive(Serialize)] pub StaticDef;}");
  signature(mono.macro(["crate_def"])?.owner,"$vis struct $name(pub DefId);");
  signature(decl,"pub struct Binder<T>{pub value:T,pub bound_vars:Vec<BoundVariableKind>,}");
  signature(decl,"pub struct ExistentialTraitRef{pub def_id:TraitDef,pub generic_args:GenericArgs,}");
  signature(decl,"pub struct Allocation{pub bytes:Bytes,pub provenance:ProvenanceMap,pub align:Align,pub mutability:Mutability,}");
  signature(decl,"pub type Bytes=Vec<Option<u8>>;");
  signature(decl,"pub type Align=u64;");
  const index=indexFamily(ctx,"ThreadLocalIndex","index_impl");
  ctx.provide(s,"api",`export {Read,Enum,ReadU128 as u128,ReadI128 as i128,ReadOk as Ok,size_of,
    type ReadOption as Option,type ReadResult as Result} from "@rc2ts/sync";
`);
  ctx.provide(mono,"inputs",`import type {Self,indexSize} from "@rc2ts/collections";
export interface Instance {
    readonly kind:"Item"|"Intrinsic"|"LlvmIntrinsic"|{Virtual:{idx:indexSize}}|"Shim";
    readonly def:Self;
}
export interface StaticDef {readonly _0:Self}
`);
  const inFile=(spec:string,dep:string)=>{
    const path=posix.relative(posix.dirname(spec),dep);
    return path.startsWith(".")?path:"./"+path;
  };
  const tys=ctx.relative(ty,"inputs"),lib=ctx.relative(root,"inputs");
  ctx.provide(ty,"inputs",`import type {Self,indexSize} from "@rc2ts/collections";
import {AllocId} from "${inFile(tys,index)}";
export const index_impl={AllocId};
export type Ty=Self;
export interface Binder<T>{readonly value:T;readonly bound_vars:readonly object[]}
export interface ExistentialTraitRef{readonly def_id:object;readonly generic_args:object}
export interface Allocation {
    readonly bytes:ReadonlyArray<number|null>;
    readonly provenance:{readonly ptrs:ReadonlyArray<readonly [indexSize,{readonly _0:Self}]>};
    readonly align:bigint;
    readonly mutability:"Not"|"Mut";
}
`);
  ctx.provide(root,"inputs",`import type {Self as Identity,indexSize,ThreadLocalIndex as Marker} from "@rc2ts/collections";
export {with_} from "${inFile(lib,ctx.relative(api,"fn"))}";
export interface Error {readonly _0:string}
export type usize=indexSize;
export type ThreadLocalIndex=typeof Marker;
export type Self<T extends usize,M extends ThreadLocalIndex>=Identity&{readonly _0:T;readonly marker:M};
`);
  return {lib,tys,mono:ctx.relative(mono,"inputs"),target:ctx.relative(target),api:ctx.relative(s,"api")};
}

export function allocationRead(tokens:Row,get:()=>RecordIndex){
  if(!["target_endianness","read_exact","from_le_bytes","from_be_bytes","index_impl","VTable"].every(k=>tokens.includes(k)))return;
  const {d,notes,emit,readers}=visitorSource(tokens,allocationGrammar);
  const p=inputs(get(),d);
  return notes(0,"use")+`import {Read,Result,Ok,u128,i128,size_of,Option,Enum} from "${p.api}";
import {Instance,StaticDef} from "${p.mono}";
import {Endian,MachineInfo} from "${p.target}";
import {Allocation,Binder,ExistentialTraitRef,Ty,index_impl} from "${p.tys}";
import {Error,with_,ThreadLocalIndex,usize,Self} from "${p.lib}";
`+emit`${notes(0,"enum","allocation")}export class @allocation extends Enum<{
${notes(4,"Function")}    Function:Instance,
${notes(4,"VTable")}    VTable:[Ty,Option<Binder<ExistentialTraitRef>>],
${notes(4,"Static")}    Static:StaticDef,
${notes(4,"Memory")}    Memory:Allocation,
${notes(4,"TypeId")}    TypeId:{ty:Ty},
}> {
${notes(4,"fn","from")}    static from(@value:@id):@allocation{
        return with_.f(@cx=>@cx.global_alloc(@value))
    }
${notes(4,"fn","retrieve")}    public @retrieve():Option<@id>{
        return with_.v(@context=>@context.vtable_allocation(this))
    }
}
${notes(0,"struct","id")}export type @id=Self<usize,ThreadLocalIndex>;
export const @id=index_impl.@id;

`+readers.map(r=>notes(0,"fn",r.method)+r.code).join("")+notes(0);
}

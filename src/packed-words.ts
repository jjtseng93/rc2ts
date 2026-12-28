// Copy-only scalar fields are safe to read from packed records. Do not
// expose an unaligned field by reference or infer a JS memory layout.
import {implementationItems} from "./associated-impl-syntax";
import {definition,distinct} from "./expansion-bridge";
import {binding} from "./flow-bindings";
import {sameBinding} from "./input-shapes";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";
import {intTraits} from "./word-pair-inputs";

// The direct serialization macro supplies the actual encoder and decoder
// methods. Expand the one-call bodies at their original generic call sites.
export function directCodec(owner:RecordScope,word:string){
  const {tokens,macros}=owner.source();
  const entries=tokens.flatMap((t,i)=>t==="!"&&tokens[i+1]==="{"&&macros.has(tokens[i-1])&&
    tokens.slice(i+2,groupEnd(tokens,i+1)-1).includes(word)?[i]:[]);
  need(entries.length===1,"unique primitive codec macro");
  const i=entries[0],macro=macros.get(tokens[i-1])!,a:Capture={};
  requireShape(macro,`macro_rules! @name{
    ($($@ty:ident $@write:ident $@read:ident),*)=>{
      $(impl<S:Encoder> Encodable<S> for $@ty {
          fn encode(&self,s:&mut S){s.$@write(*self);}
        }
        impl<D:Decoder> Decodable<D> for $@ty {
          fn decode(d:&mut D)->$@ty{d.$@read()}
        }
      )*
    }
  }`,a);
  distinct([a.ty,a.write,a.read]);
  const rows=parts(tokens.slice(i+2,groupEnd(tokens,i+1)-1)).filter(r=>r[0]===word);
  need(rows.length===1&&rows[0].length===3&&owner.primitive(word)&&a.name===tokens[i-1]&&
    tokens.indexOf(a.name)<i&&tokens.filter((t,k)=>t===a.name&&tokens[k-2]==="macro_rules").length===1,"primitive codec entry");
  const [,emit,read]=rows[0];
  need(emit==="emit_"+word&&read==="read_"+word,"primitive width");
  signature(owner,"fn "+emit+"(&mut self,v:"+word+");");
  signature(owner,"fn "+read+"(&mut self)->"+word+";");
  signature(owner,"pub trait Encodable<S:Encoder>:PointeeSized{fn encode(&self,s:&mut S);}");
  signature(owner,"pub trait Decodable<D:Decoder>:Sized{fn decode(d:&mut D)->Self;}");
  return {emit,read};
}

function inputs(ctx:RecordIndex){
  const s=ctx.scope,codec=definition(s,"Encoder","trait","rustc_serialize::serialize");
  const {emit,read}=directCodec(codec,"u128");
  let module="";
  for(const [name,form] of [
    ["Encoder",`{ ${emit}(v: bigint): void }`],
    ["Decoder",`{ ${read}(): bigint }`],
    ["Encodable","<S, Self> { encode(self: Self, s: S): void }"],
    ["Decodable","<D, Self> { decode(d: D): Self }"]
  ]){
    const b=binding(s,name,"trait");
    need(b.owner===codec,"serializer trait");
    ctx.contractType(b,"export interface "+name+" "+form+"\n");
    module=ctx.contractExport(["rustc_serialize",name],b);
  }
  const owner=definition(s,"StableHash","trait","rustc_data_structures::stable_hash");
  definition(s,"StableHashCtxt","trait",owner.id);
  signature(owner,"pub trait StableHash{fn stable_hash<Hcx:StableHashCtxt>(&self,hcx:&mut Hcx,hasher:&mut StableHasher);}");
  const h=s.find(["StableHasher"]);
  need(h?.name==="StableSipHasher128"&&h.kind==="type"&&h.owner.registry?.startsWith("rustc-stable-hash-")&&
    h.owner.id==="rustc_stable_hash::hashers"&&sameBinding(owner.find(["StableHasher"]),h),"stable hasher");
  const row=h.owner.parent?.()?.packageTokens?.();
  need(row?.some((t,i)=>t==="type"&&row.slice(i,i+9).join("")==="typeStableSipHasher128=super::StableHasher<SipHasher128>"),"stable hasher type");
  need(s.find(["Ordering"])?.external==="core::cmp::Ordering"&&s.find(["fmt"])?.external==="alloc::fmt","standard traits");
  for(const t of ["Display","UpperHex","Formatter","Result"])
    need(s.find(["fmt",t])?.external==="core::fmt::"+t,"format trait "+t);
  need(s.primitive("u128")&&s.primitive("bool")&&["Option","PartialEq","PartialOrd","From"].every(t=>s.prelude(t)),"packed word prelude");
  return {emit,read,module,hash:intTraits(ctx,owner,"u128")};
}

// Distinguish overloads from each other and from the wider pair
// dictionary. Shared anonymous method keys otherwise merge in native AOT.
function table(ctx:RecordIndex,name:string){
  return `import type { ${name} } from ${JSON.stringify(ctx.relative(ctx.scope))};
import { PackedWord, packed_fmt as fmt } from "@rc2ts/host";
import type { Ordering } from "@rc2ts/collections";
export { packed_fmt as fmt, WideWord as u128 } from "@rc2ts/host";
export type { Ordering, Optional as Option, bool } from "@rc2ts/collections";
type Format = { fmt(self: ${name}, f: fmt.Formatter): fmt.Result };
class Formats {
    declare Display_for${name}: Format;
    declare UpperHex_for${name}: { fmt_(self: ${name}, f: fmt.Formatter): fmt.Result };
}
class Table {
    readonly ${name} = PackedWord;
    readonly fmt = new Formats();
    declare From${name}_foru128: { from(value: ${name}): bigint };
    declare Fromu128_for${name}: { from_(value: bigint): ${name} };
    declare PartialEq_u128_for${name}: { eq(self: ${name}, other: bigint): boolean };
    declare PartialOrd_u128_for${name}: { partial_cmp(self: ${name}, other: bigint): Ordering | null };
    declare StableHash_for${name}: { stable_hash_<C extends object>(self: ${name}, hcx: C, hasher: { write_u128(n: bigint): void }): void };
}
export const impl = new Table();
`;
}

function operation(row:Row,m:Capture,seen:Set<string>){
  const a={...m};
  function add(key:string,text:string){
    need(!seen.has(key),"duplicate packed operation");
    seen.add(key);
    return substitute(text,a);
  }
  if(shape(row,"impl @name{#[inline]pub fn @get(self)->u128{self.0}}",a)){
    m.get=typeName(a.get);
    return add("get",`export class @name extends impl.@name {
    @get(): u128 { return this._0 }
}`);
  }
  if(shape(row,"impl From<@name> for u128{#[inline]fn from(@v:@name)->Self{@v.@get()}}",a))
    return add("to",`impl.From${m.name}_foru128 = {
    from(@v: @name) { return @v.@get() }
}`);
  if(shape(row,"impl From<u128> for @name{#[inline]fn from(@v:u128)->Self{Self(@v)}}",a))
    return add("from",`impl.Fromu128_for${m.name} = {
    from_(@v: u128) { return new @name(@v) }
}`);
  if(shape(row,"impl PartialEq<u128>for @name{#[inline]fn eq(&self,@other:&u128)->bool{({self.0})==*@other}}",a))
    return add("eq",`impl.PartialEq_u128_for${m.name} = {
    eq(self, @other: u128): bool { return self._0 === @other }
}`);
  if(shape(row,"impl PartialOrd<u128>for @name{#[inline]fn partial_cmp(&self,@other:&u128)->Option<Ordering>{{self.0}.partial_cmp(@other)}}",a))
    return add("ord",`impl.PartialOrd_u128_for${m.name} = {
    partial_cmp(self, @other: u128): Option<Ordering> { return u128(self._0).partial_cmp(@other) }
}`);
  if(shape(row,"impl fmt::@trait for @name{#[inline]fn fmt(&self,@f:&mut fmt::Formatter<'_>)->fmt::Result{{self.0}.fmt(@f)}}",a)){
    need(["Display","UpperHex"].includes(a.trait)&&a.f!=="fmt","integer formatting");
    return add(a.trait,`impl.fmt.${a.trait}_for${m.name} = {
    fmt${a.trait==='UpperHex'?'_':''}(self, @f: fmt.Formatter<"_">): fmt.Result { return fmt(self._0).fmt${a.trait==="UpperHex"?"X":""}(@f) }
}`);
  }
  if(shape(row,`impl StableHash for @name{
    #[inline] fn stable_hash<@C:StableHashCtxt>(&self,@c:&mut @C,@h:&mut StableHasher){{self.0}.stable_hash(@c,@h)}
  }`,a)){
    distinct([a.c,a.h,"self","StableHash"]);
    return add("hash",`impl.StableHash_for${m.name} = {
    stable_hash_<@C extends StableHashCtxt>(self: @name, @c: @C, @h: StableHasher) {
        StableHash.stable_hash(self._0, @c, @h)
    }
}`);
  }
  if(shape(row,`impl<@S:Encoder>Encodable<@S>for @name{#[inline]fn encode(&self,@s:&mut @S){{self.0}.encode(@s);}}`,a))
    return add("encode",`export function implS<@S extends Encoder>(): Encodable<@S, @name> {
    return { encode(self, @s: @S) { @s.@emit(self._0) } }
}`);
  if(shape(row,`impl<@D:Decoder>Decodable<@D>for @name{#[inline]fn decode(@d:&mut @D)->Self{Self(u128::decode(@d))}}`,a)){
    need(a.d!==a.name,"word constructor");
    return add("decode",`export function implD<@D extends Decoder>(): Decodable<@D, @name> {
    return { decode(@d: @D) { return new @name(@d.@read()) } }
}`);
  }
  throw SyntaxError("unsupported packed word operation "+row.slice(0,8).join(" "));
}

export function packedWords(tokens:Row,get:()=>RecordIndex){
  if(!["u128","packed","StableHash","UpperHex","PartialOrd","Encodable"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["struct","impl"]),m:Capture={};
  if(!plan||!shape(plan.items[0].d.row,`#[derive(Copy,Clone,Debug,Hash,PartialEq,Eq,PartialOrd,Ord)]
    #[repr(packed(8))]pub struct @name(pub u128);`,m))return;
  const expected=new Set(["Ordering","fmt","Decodable","Decoder","Encodable","Encoder","StableHash","StableHashCtxt","StableHasher"]);
  const ctx=get(),s=ctx.scope;
  for(const u of plan.groups.flat()){
    const b=s.find([u.local]);
    need(b&&!u.glob&&u.local===u.path.at(-1)&&expected.delete(u.local)&&sameBinding(s.find(u.path),b),"packed word import");
  }
  need(!expected.size,"complete packed word imports");
  m.name=typeName(m.name);
  distinct([m.name,"impl","implS","implD","u128","fmt","PartialEq","PartialOrd","StableHash","bool","Option","Ordering"]);
  const {emit,read,module,hash}=inputs(ctx),seen=new Set<string>();
  m.emit=emit;m.read=read;
  const out=[...plan.notes(1),
    'import { Ordering, fmt, impl, u128, Option, bool } from '+JSON.stringify(ctx.relative(s,"api")),
    'import { Decodable, Decoder, Encodable, Encoder } from '+JSON.stringify(module),
    'import { StableHash, StableHashCtxt, StableHasher } from '+JSON.stringify(hash.spec)];
  for(const {at,d} of plan.items.slice(1))
    out.push("",...plan.notes(at+d.row.length-1),operation(d.row,m,seen));
  need(seen.size===10&&m.get,"complete packed operations");
  ctx.provide(s,"api",table(ctx,m.name));
  return [...out,...plan.notes(Infinity),"export { impl }",""].join("\n");
}

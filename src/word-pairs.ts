// Copyable two-word records, generic component traits and specialized
// Hasher dispatch. Packed transparent values have no addressable TS field
// reference; reads copy an immutable value. Byte encoding remains explicit.
import {basename} from "node:path";
import {implementationItems} from "./associated-impl-syntax";
import {distinct} from "./expansion-bridge";
import {sameBinding} from "./input-shapes";
import {attributeComment} from "./item-attributes";
import type {Row} from "./item-syntax";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import {shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";
import {substitute} from "./visitor-walker";
import {pairInputs,pairApi} from "./word-pair-inputs";
import {pairMethods} from "./word-pair-methods";

function implementation(row:Row,m:Capture,seen:Set<string>){
  const a:Capture={...m,component_for_u64:m.component+"_for_u64",component_for:m.component+"_for",dispatch_forH:m.dispatch+"_forH",dispatch_forUnhasher:m.dispatch+"_forUnhasher"};
  function emit(key:string,head:string,...body:string[]){
    const sub=(s:string)=>substitute(s,a),id=sub(key);
    need(!seen.has(id),"unique pair impl "+id);
    seen.add(id);
    if(key==="FromStableHash_for@name")
      return ["impl."+id+" = new class {","    "+sub(head)+" {",...body.map(sub).map(indent).map(indent),"    }","}"];
    if(key!=="StableHash_for@name")
      return ["impl."+id+" = function "+sub(head)+" {",...body.map(sub).map(indent),"}"];
    return ["impl."+id+" = {","    "+sub(head)+" {",...body.map(sub).map(indent).map(indent),"    }","}"];
  }
  const conv="impl @component for ";
  if(shape(row,conv+"@word{#[inline]fn @get(&self)->u64{@word::as_u64(*self)}}",a))
    return emit("@component_for@word","@get(self): u64","return @word.as_u64(self)");
  if(shape(row,conv+"u64{#[inline]fn @get(&self)->u64{*self}}",a))
    return emit("@component_for_u64","@get(self): u64","return self");
  if(shape(row,"impl Hash for @name{#[inline]fn hash<@H:Hasher>(&self,@state:&mut @H){@state.@write(self);}}",a)){
    distinct([a.state,"impl","self"]);
    return emit("Hash_for@name","hash<@H extends Hasher>(self: @name, @state: @H)","@state.@write(self)");
  }
  const receiver="fn @write(&mut self,@value:&@name)";
  if(shape(row,"impl<@H:Hasher>@dispatch for @H{#[inline]default "+receiver+"{self.write_u64(@value.0);self.write_u64(@value.1);}}",a))
    return emit("@dispatch_forH","@write(self, @value: @name)","self.write_u64(@value._0)","self.write_u64(@value._1)");
  if(shape(row,"impl @dispatch for crate::unhash::Unhasher{#[inline]"+receiver+"{self.write_u64(@value.0.wrapping_add(@value.1));}}",a)){
    distinct([a.value,"self","u64"]);
    return emit("@dispatch_forUnhasher","@write(self, @value: @name)","self.write_u64(new u64(@value._0).wrapping_add(@value._1))");
  }
  if(shape(row,"impl FromStableHash for @name{type Hash=StableHasherHash;#[inline]fn from(StableHasherHash([@x,@y]):Self::Hash)->Self{@name(@x,@y)}}",a)){
    distinct([a.x,a.y,m.name]);
    const fields=[a.x,a.y].map((id,i)=>id==="_"+i?id:"_"+i+": "+id).join(", ");
    return emit("FromStableHash_for@name","Hash = StableHasherHash;\n    from({ StableHasherHash: { "+fields+" } }: StableHasherHash): @name","return @name.new(@x, @y)");
  }
  if(shape(row,`impl StableHash for @name{fn stable_hash<@H:StableHashCtxt>(&self,@cx:&mut @H,@h:&mut StableHasher){
    let &@name(@a,@b)=self;@a.stable_hash(@cx,@h);@b.stable_hash(@cx,@h);}}`,a)){
    distinct([a.cx,a.h,a.a,a.b,"StableHash","self"]);
    return emit("StableHash_for@name","stable_hash<@H extends StableHashCtxt>(self: @name, @cx: @H, @h: StableHasher)",
      "const { _0: @a, _1: @b } = self","StableHash.stable_hash(@a, @cx, @h)","StableHash.stable_hash(@b, @cx, @h)");
  }
  for(const ty of [a.name,a.packed]){
    const wrapped=ty===a.packed;
    const copy=wrapped?"let @copy=self.0;":"";
    const display=wrapped?"@copy.fmt(@f)":'write!(@f,"{:x}-{:x}",self.0,self.1)';
    if(shape(row,"impl std::fmt::Display for "+ty+"{"+(wrapped?"#[inline]":"")+
        "fn fmt(&self,@f:&mut std::fmt::Formatter<'_>)->std::fmt::Result{"+copy+display+"}}",a)){
      distinct([a.f,"self","impl","write",...wrapped?[a.copy]:[]]);
      return emit("Display_for"+ty,"fmt(self, @f: fmt.Formatter): fmt.Result",
        ...wrapped?["const @copy = self._0","return impl.Display_for"+a.name+"(@copy, @f)"]:['return write(@f, "{:x}-{:x}", self._0, self._1)']);
    }
    const enc=wrapped?"@copy.encode(@s);":"@s.emit_raw_bytes(&self.@to());";
    if(shape(row,"impl<@E:Encoder>Encodable<@E>for "+ty+"{#[inline]fn encode(&self,@s:&mut @E){"+copy+enc+"}}",a)){
      distinct([a.s,"impl","self",a.name,...wrapped?[a.copy]:[]]);
      return emit("Encodable_for"+ty,"encode<@E extends Encoder>(self: "+ty+", @s: @E)",
        ...wrapped?["const @copy = self._0","impl.Encodable_for"+a.name+"(@copy, @s)"]:["@s.emit_raw_bytes(@name.@to(self))"]);
    }
    const dec=wrapped?"Self(@name::decode(@d))":"@name::@from(@d.read_raw_bytes(16).try_into().unwrap())";
    if(shape(row,"impl<@D:Decoder>Decodable<@D>for "+ty+"{#[inline]fn decode(@d:&mut @D)->Self{"+dec+"}}",a)){
      distinct([a.d,"impl",a.name]);
      return emit("Decodable_for"+ty,"decode<@D extends Decoder>(@d: @D): "+ty,
        wrapped?"return { _0: impl.Decodable_for"+a.name+"(@d) }":"return @name.@from(@d.read_raw_bytes(16n).try_into().unwrap())");
    }
    const src=wrapped?a.name:a.packed;
    if(shape(row,"impl From<"+src+"> for "+ty+"{#[inline]fn from(@f:"+src+")->"+ty+"{"+(wrapped?"@packed(@f)":"@f.0")+"}}",a))
      return emit("From"+src+"_for"+ty,"from(@f: "+src+"): "+ty,wrapped?"return { _0: @f }":"return @f._0");
  }
  throw SyntaxError("unsupported pair implementation "+row.slice(0,10).join(" "));
}

export function wordPairs(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["StableHasherHash","Unhasher","Encoder","packed","wrapping_add","trait"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["struct","trait","impl"]);
  if(!plan)return;
  const ctx=resolve.recordIndex(),s=ctx.scope,stem=basename(s.file,".rs"),uses=plan.groups.flat();
  const m:Capture={stem},code=new Map<number,Row>(),sigs:Row=[];
  const expected=new Set(["Hash","Hasher","Decodable","Decoder","Encodable","Encoder","FromStableHash","StableHash","StableHashCtxt","StableHasher","StableHasherHash"]);
  for(const u of uses){
    const b=s.find([u.local]);
    need(!u.glob&&b&&sameBinding(s.find(u.path),b)&&u.local===u.path.at(-1),"pair import "+u.local);
    if(!expected.delete(u.local)){
      need(!m.word&&b.owner.id==="rustc_hashes","word type");
      m.word=typeName(u.local);
    }
  }
  need(!expected.size&&m.word&&s.primitive("u64")&&s.primitive("u128")&&s.primitive("u8")&&s.prelude("From")&&s.prelude("String"),"word pair inputs");
  for(const {kind,d,at} of plan.items){
    if(kind==="impl")continue;
    const attrs=d.attrs.map(a=>attributeComment(["#","[",...a,"]"]));
    let head:string;
    if(shape(d.row,"#[derive(Eq,PartialEq,Ord,PartialOrd,Debug,Clone,Copy)]#[repr(C)]pub struct @name(u64,u64);",m)){
      head="export type @name = Readonly<{ _0: u64, _1: u64 }>";
    }else if(shape(d.row,"#[repr(packed)]#[derive(Eq,PartialEq,Ord,PartialOrd,Debug,Clone,Copy,Hash)]pub struct @packed(@name);",m)){
      head="export type @packed = { readonly _0: @name }";
    }else if(shape(d.row,"pub trait @component{fn @get(&self)->u64;}",m)){
      head="export type @component = @word | u64";
    }else if(shape(d.row,"trait @dispatch{fn @write(&mut self,@arg:&@name);}",m)){
      head="export interface @dispatch<H> {\n    @write(self: H, @arg: @name): void\n}";
    }else throw SyntaxError("unsupported pair declaration");
    code.set(at,[...attrs,substitute(head,m)]);
  }
  need(code.size===4&&m.component&&m.dispatch&&m.packed&&m.name,"complete pair declarations");
  distinct([m.name,m.word,m.dispatch,m.component,m.packed,m.write,m.get,"impl","u64","u128","fmt","format","write","Bytes","StableHash"]);
  const src=pairInputs(ctx,m.word);
  const out=[
    'import { Hasher, impl, '+m.get+', u64, u128, Bytes, fmt, format, write } from "./'+stem+'.api"',
    'import { '+m.word+' } from "'+src.wordPath+'"',
    'import { StableHash } from "'+src.stable.spec+'"',
    'import { Decoder, Encoder, StableHashCtxt, StableHasher, StableHasherHash } from "./'+stem+'.api"',
    ""
  ];
  const seen=new Set<string>();
  for(const {d,at} of plan.items){
    out.push(...plan.notes(at+1));
    if(code.has(at))out.push(...code.get(at)!);
    else if(d.row[1]===m.name&&d.row[2]==="{"){
      need(!sigs.length,"unique pair implementation");
      out.push(...pairMethods(d.row.slice(3,-1),m,sigs,plan.notes,at+3));
    }else out.push(...implementation(d.row,m,seen));
    out.push("");
  }
  need(sigs.length&&seen.size===15,"complete trait implementations");
  ctx.provide(s,"api",pairApi(m,sigs,src));
  return [...out,...plan.notes(Infinity),"export { impl }"].join("\n")+"\n";
}

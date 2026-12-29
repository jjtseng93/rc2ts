import {sections,definition,distinct} from "./expansion-bridge";
import {read,print} from "./choice-head";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {internalSymbol} from "./internal-symbol";
import {signature} from "./lint-handler";
import {source,requireCode} from "./jit-lanes";
import {stringToken} from "./record-code";

// The external stable hasher is a byte sink. Which bytes to feed it
// (including the fixed-width length prefix) belongs to the local impls.
function textHash(ctx:RecordIndex){
  const s=definition(ctx.scope,"StableHash","trait","rustc_data_structures::stable_hash");
  const h=ctx.scope.find(["StableHasher"]);
  need(h?.owner.registry==="rustc-stable-hash-0.1.2"&&h.fixedAlias&&h.owner.id==="rustc_stable_hash::hashers"&&
    h.name==="StableSipHasher128","stable hashing backend");
  const pkg=h.owner.parent?.();
  requireCode(source(pkg),"pub type StableSipHasher128=super::StableHasher<SipHasher128>;");
  const ext=source(pkg?.child("stable_hasher"));
  requireCode(ext,"pub fn new()->Self{Default::default()}");
  requireCode(ext,"pub fn finish<W:FromStableHash<Hash=H::Hash>>(self)->W{W::from(self.state.finish())}");
  requireCode(ext,"fn write_usize(&mut self,i:usize){self.state.short_write((i as u64).to_le_bytes());}");
  requireCode(ext,"fn write(&mut self,bytes:&[u8]){self.state.write(bytes);}");
  const sip=source(pkg?.child("sip128"));
  requireCode(sip,"fn c_rounds(state:&mut State){compress!(state);}");
  requireCode(sip,"fn d_rounds(state:&mut State){compress!(state);compress!(state);compress!(state);}");
  signature(s,"use std::hash::{BuildHasher,Hasher};");
  signature(s,"pub use rustc_stable_hash::{FromStableHash,SipHasher128Hash as StableHasherHash,StableSipHasher128 as StableHasher,};");
  const data=s.source();
  const trait=data.items.get("StableHash")!.row;
  read(trait,"pub trait StableHash{fn stable_hash<Hcx:StableHashCtxt>(&self,hcx:&mut Hcx,hasher:&mut StableHasher);}");
  const name="impl_stable_traits_for_int";
  const rule=data.macros.get(name);
  need(rule&&data.tokens.filter((v,i)=>v===name&&data.tokens[i-1]==="!").length===1,"integer impl macro");
  const m=read(rule,`macro_rules! impl_stable_traits_for_int{
    ($ty:ty,$write_ty_method:ident)=>{
        impl StableHash for $ty @@hash
        impl StableOrd for $ty @@order
    };
  }`);
  read(m.hash,"{#[inline] fn stable_hash<Hcx>(&self,_:&mut Hcx,hasher:&mut StableHasher){hasher.$write_ty_method(*self);}}");
  signature(s,"impl_stable_traits_for_int!(usize,write_usize);");
  const integer=["impl","StableHash","for","usize",...m.hash.filter(v=>v!=="$").map(v=>v==="write_ty_method"?"write_usize":v)];
  function impl(type:string,body:string){
    const d=data.implementations.find(d=>d.row.slice(0,4).join(" ")==="impl StableHash for "+type.split(" ")[0]);
    need(d,"text hashing impl");
    read(d.row,`impl StableHash for ${type}{${type==="[ u8 ]"?"":"#[inline]"}
        fn stable_hash<Hcx:StableHashCtxt>(&self,hcx:&mut Hcx,hasher:&mut StableHasher){${body}}
    }`);
    return d.row;
  }
  const rs=["use std::hash::Hasher; pub use rustc_stable_hash::StableSipHasher128 as StableHasher;",...trait,...integer,
    ...impl("[ u8 ]","self.len().stable_hash(hcx,hasher);hasher.write(self);"),
    ...impl("str","self.as_bytes().stable_hash(hcx,hasher);"),
    ...impl("String","self[..].stable_hash(hcx,hasher);")].join(" ");
  const ts=`import {StableHashCtxt,StableHasher, str, usize} from "@rc2ts/hasher";
export {StableHasher};
export interface StableHash{
  stable_hash<Hcx extends StableHashCtxt>(hcx:Hcx,hasher:StableHasher):void;
}
class StableHash_for_usize{
    static stable_hash<Hcx>(self:usize,_:Hcx,hasher:StableHasher){hasher.write_usize(self);}
}
class StableHash_for_u8s{
    static stable_hash<Hcx extends StableHashCtxt>(self:Uint8Array,hcx:Hcx,hasher:StableHasher){
        StableHash_for_usize.stable_hash(self.length,hcx,hasher);
        hasher.write(self);
    }
}
class StableHash_for_str{
    static stable_hash<Hcx extends StableHashCtxt>(self:str,hcx:Hcx,hasher:StableHasher){
        StableHash_for_u8s.stable_hash(self.as_bytes(),hcx,hasher);
    }
}
export class StableHash_for_String extends str{
    stable_hash<Hcx extends StableHashCtxt>(hcx:Hcx,hasher:StableHasher){
        StableHash_for_str.stable_hash(this,hcx,hasher);
    }
}
`;
  checkSimilarity(s.id,rs,ts);
  return ctx.provide(s,"text",ts);
}

export function stableMangle(t:Row,get:()=>RecordIndex){
  if(!["StableHasher","push_ident","encode_integer_62","with_stable_hashing_context"].every(n=>t.includes(n)))return;
  const m=sections(t);
  read(m.imports,`use std::fmt::Write;
    use rustc_data_structures::stable_hash::{StableHash,StableHasher};
    use rustc_hashes::Hash64;
    use rustc_hir::def_id::CrateNum;
    use rustc_middle::ty::{Instance,TyCtxt};
    use crate::v0;`);
  need(m.items.length===2,"symbol digest and output");
  const [main,helper]=m.items;
  const a=read(main.body,`pub(super) fn @entry<'tcx>(
    tcx:TyCtxt<'tcx>, instance:Instance<'tcx>, @origin:Option<CrateNum>, @name:impl FnOnce()->String,
  )->String{
    let crate_num=if let Some(@id)=@origin{@id}else{instance.def_id().krate};
    let mut symbol=@@prefix.to_string();
    v0::push_ident(tcx.crate_name(crate_num).as_str(),&mut symbol);
    let @hash=tcx.with_stable_hashing_context(|mut hcx|{
        let mut hasher=StableHasher::new();
        @name().stable_hash(&mut hcx,&mut hasher);
        hasher.finish::<Hash64>().as_u64()
    });
    @push(@hash,&mut symbol);
    symbol
  }`);
  const b=read(helper.body,`fn @push(@hash:u64,@out:&mut String){
    let @hash=v0::encode_integer_62(@hash);
    let hash_len=@hash.len();
    let _=write!(@out,"{hash_len}H{}",&@hash[..hash_len-1]);
  }`,{push:a.push});
  const prefix=stringToken(a.prefix[0]);
  need(prefix!==undefined&&a.prefix.length===1,"symbol prefix");
  const globals=["v0","write","StableHash","StableHasher","Hash64","CrateNum","Instance","TyCtxt","Option","String","u64",a.entry[0],a.push[0]];
  distinct([...globals,a.origin[0],a.name[0],a.hash[0],"tcx","instance","crate_num","symbol","hcx","hasher"]);
  distinct([...globals,b.hash[0],b.out[0],"input","hash_len"]);
  const ctx=get(),s=ctx.scope;
  const ids=definition(s,"CrateNum","struct","rustc_span::def_id");
  signature(ids,"pub krate:CrateNum,");
  const inst=definition(s,"Instance","struct","rustc_middle::ty::instance");
  signature(inst,"pub fn def_id(&self)->DefId");
  const ty=definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  signature(ty,"pub fn with_stable_hashing_context<R>(self,f:impl FnOnce(StableHashState<'_>)->R)->R");
  signature(ty.parent?.()?.parent?.()?.child("queries"),"query crate_name(_:CrateNum)->Symbol");
  const hasher=textHash(ctx);
  const printer=definition(s,"v0::push_ident","fn","rustc_symbol_mangling::v0");
  definition(s,"v0::encode_integer_62","fn",printer.id);
  const v0=internalSymbol(ctx,printer);
  const word=definition(s,"Hash64","struct","rustc_hashes");
  need(ctx.load(word)?.includes("impl.FromStableHash_forHash64 ="),"digest conversion");
  const api=ctx.provide(s,"api",`import {Hash64 as Word} from "${ctx.link(word)}";
import {impl,SipHasher128Hash} from "${ctx.relative(word,"api")}";
import {String} from "@rc2ts/mangle";
import type {StableHashCtxt} from "@rc2ts/hasher";
export {String};
export {StableHash_for_String as StableHash, StableHasher} from "${hasher}";
export type Option<T>=T|null;
export type u64=bigint;
export type CrateNum=number;
declare const lifetime:unique symbol;
export interface Instance<tcx>{
    readonly [lifetime]?:tcx;
    def_id():{krate:CrateNum};
}
export interface TyCtxt<tcx>{
    crate_name(crate_num:CrateNum):{as_str():string};
    with_stable_hashing_context<R>(f:(state:tcx&StableHashCtxt)=>R):R;
}
export class Hash64{
    constructor(readonly word:Word){}
    static from(digest:[bigint,bigint]){
        return new Hash64(impl.FromStableHash_forHash64.from(new SipHasher128Hash(digest)));
    }
    as_u64(){return Word.as_u64(this.word);}
}
export function write(out:String,format:"{hash_len}H{}",hash_len:number,hash:string){
    out.push_str(hash_len+"H"+hash);
}
`);
  return [...m.header,`import {write,StableHash,StableHasher,Hash64,CrateNum,Instance,TyCtxt,Option,String,u64} from "${api}";
import * as v0 from "${v0}";
`,...main.docs,print(a,`export function @entry<tcx>(
    tcx:TyCtxt<tcx>,
    instance:Instance<tcx>,
    @origin:Option<CrateNum>,
    @name:()=>StableHash,
):string{`),...main.comments.map(c=>"    "+c),print(a,`    let crate_num=@origin??instance.def_id().krate;
    let symbol=String.from(`)+JSON.stringify(prefix)+print(a,`);
    v0.push_ident(tcx.crate_name(crate_num).as_str(),symbol);
    let @hash=tcx.with_stable_hashing_context(hcx=>{
        let hasher=StableHasher.new();
        @name().stable_hash(hcx,hasher);
        return hasher.finish(Hash64).as_u64();
    });
    @push(@hash,symbol);
    return symbol.value;
}
`),...helper.docs,...helper.comments,print(b,`function @push(input:u64,@out:String){
    let @hash=v0.encode_integer_62(input);
    let hash_len=@hash.length;
    write(@out,"{hash_len}H{}",hash_len,@hash.slice(0,hash_len-1));
}
`),...m.footer].join("\n");
}

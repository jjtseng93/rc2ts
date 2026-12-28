// Lower an external fixed-size codec whose key is an existing translated
// u64 record and whose value is a branded u32 index. Never reinterpret
// varints or arbitrary byte arrays as fixed little-endian fields.
import {basename} from "node:path";
import {print,read} from "./choice-head";
import {distinct,sections} from "./expansion-bridge";
import {indexBrand} from "./index-type";
import type {Row} from "./item-syntax";
import {includes} from "./clock-inputs";
import type {RecordIndex,RecordScope} from "./record-index";
import {need} from "./traversal-model";
import {translatedWord} from "./word-pair-inputs";

function signature(s:RecordScope,text:string){
  need(includes(s.packageTokens?.()??[],text),"odht contract "+text);
}
function contract(s:RecordScope){
  const trait=s.find(["odht","Config"]),table=s.find(["odht","HashTableOwned"]),hash=s.find(["odht","UnHashFn"]);
  need(trait?.kind==="trait"&&trait.owner.id==="odht"&&trait.owner.registry==="odht-0.3.1"&&
    table?.kind==="struct"&&table.owner===trait.owner&&hash?.kind==="struct"&&hash.owner.id==="odht::unhash"&&
    hash.owner.registry===trait.owner.registry,"locked odht definitions");
  signature(trait.owner,`pub trait Config {
    type Key;type Value;type EncodedKey:ByteArray;type EncodedValue:ByteArray;type H:HashFn;
    fn encode_key(k:&Self::Key)->Self::EncodedKey;
    fn encode_value(v:&Self::Value)->Self::EncodedValue;
    fn decode_key(k:&Self::EncodedKey)->Self::Key;
    fn decode_value(v:&Self::EncodedValue)->Self::Value;
  }`);
  signature(trait.owner,"pub struct HashTableOwned<C:Config>{");
  signature(trait.owner,"pub fn get(&self,key:&C::Key)->Option<C::Value>");
  signature(trait.owner,"pub fn insert(&mut self,key:&C::Key,value:&C::Value)->Option<C::Value>");
  signature(hash.owner,`impl HashFn for UnHashFn{
    #[inline] fn hash(bytes:&[u8])->u32{
      let len=bytes.len();
      u32::from_le_bytes(bytes[len-4..].try_into().unwrap())
    }
  }`);
}

export function tableCodec(tokens:Row,index?:()=>RecordIndex){
  if(!index||!["HashTableOwned","encode_key","encode_value","UnHashFn"].every(k=>tokens.includes(k)))return;
  const ctx=index(),s=ctx.scope,{header,imports,items,footer}=sections(tokens);
  need(items.length===3&&s.prelude("Clone")&&s.prelude("Default")&&["u32","u64","u8"].every(s.primitive),
    "expected unit configuration and index");
  const [unit,impl,alias]=items;
  const a=read(imports,"use rustc_hashes::@word; use rustc_span::def_id::@index;");
  const b=read(unit.body,"#[derive(Clone,Default)] pub struct @config;",a);
  const c=read(impl.body,`impl odht::Config for @config{
    type Key=@word;type Value=@index;
    type EncodedKey=[u8;8];type EncodedValue=[u8;4];type H=odht::UnHashFn;
    #[inline] fn encode_key(@k:&@word)->[u8;8]{@k.as_u64().to_le_bytes()}
    #[inline] fn encode_value(@v:&@index)->[u8;4]{@v.as_u32().to_le_bytes()}
    #[inline] fn decode_key(@kb:&[u8;8])->@word{@word::new(u64::from_le_bytes(*@kb))}
    #[inline] fn decode_value(@vb:&[u8;4])->@index{@index::from_u32(u32::from_le_bytes(*@vb))}
  }`,b);
  const d=read(alias.body,"pub type @map=odht::HashTableOwned<@config>;",c);
  const ids=[a.word[0],a.index[0],b.config[0],d.map[0],"u8","u64","u32","odht","newtype_index"];
  for(const name of [c.k,c.v,c.kb,c.vb])distinct([...ids,name[0]]);
  contract(s);
  const {h}=translatedWord(ctx,a.word[0]);
  const value=s.find(a.index);
  need(value?.owner.id==="rustc_span::def_id"&&value.indexType&&value.indexMax,"expected typed index");
  const brand=indexBrand(value.owner.id+"::"+value.name);
  ctx.provide(s,"api",`import { newtype_index } from "@rc2ts/collections";
export { odht, ByteArray as u8, Little64 as u64, Little32 as u32 } from "@rc2ts/host";
export { ${a.word[0]} } from "${ctx.link(h)}";
export type ${value.name} = number & ${brand};
export const ${value.name} = newtype_index<${value.name}>(${value.indexMax});
`);
  const stem=basename(s.file,".rs");
  return [...header,print(a,`import { @word, @index, odht, u8, u64, u32 } from "./${stem}.api";`),
    ...unit.docs,...unit.comments,...impl.docs,print(c,"export class @config extends odht.Config {"),...impl.comments,
    print(c,`    declare Key:@word;
    declare Value:@index;
    declare EncodedKey:u8<8>;
    declare EncodedValue:u8<4>;
    readonly H = odht.UnHashFn;
    encode_key(@k:@word):u8<8>{
        return new u64(@word.as_u64(@k)).to_le_bytes()
    }
    encode_value(@v:@index):u8<4>{
        return new u32(@v).to_le_bytes()
    }
    decode_key(@kb:u8<8>):@word{
        return @word.new(u64.from_le_bytes(@kb))
    }
    decode_value(@vb:u8<4>):@index{
        return @index.from_u32(u32.from_le_bytes(@vb))
    }
}`),...alias.docs,...alias.comments,print(d,"export type @map=odht.HashTableOwned<@config>;"),...footer,""].join("\n");
}

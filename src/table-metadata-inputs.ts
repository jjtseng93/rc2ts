// Metadata reads an unmodified borrowed table, while encoding clones
// the allocation before merging entries assigned after parallelization.
import {includes} from "./clock-inputs";
import {definition} from "./expansion-bridge";
import {indexBrand} from "./index-type";
import {signature} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {translatedWord} from "./word-pair-inputs";

export function metadataInputs(ctx:RecordIndex,alias:string){
  const s=ctx.scope;
  const block=definition(s,"OwnedSlice","struct","rustc_data_structures::owned_slice");
  signature(block,"#[derive(Clone)] pub struct OwnedSlice{");
  signature(block,"pub fn slice(self,slicer:impl FnOnce(&[u8])->&[u8])->OwnedSlice");
  signature(block,"impl Borrow<[u8]> for OwnedSlice{#[inline]fn borrow(&self)->&[u8]{self}}");
  const slice=s.find(["OwnedSlice"])!;
  ctx.contractType(slice,`export interface OwnedSlice {
    borrow():Uint8Array;
    clone():OwnedSlice;
    slice(f:(blob:Uint8Array)=>Uint8Array):OwnedSlice;
}
`);
  const owner=ctx.contractExport(["rustc_data_structures","owned_slice","OwnedSlice"],slice);
  const codec=definition(s,"DefPathHashMap","type","rustc_hir_id::def_path_hash_map");
  const cfg=s.find([alias]);
  need(cfg?.owner===codec&&cfg.kind==="struct"&&cfg.name==="Config","typed table config");
  const code=ctx.load(codec);
  need(code&&code.includes("export class Config extends odht.Config {")&&
    code.includes("export type DefPathHashMap=odht.HashTableOwned<Config>;")&&
    code.includes("declare Key:Hash64;")&&code.includes("declare Value:DefIndex;")&&
    code.includes("readonly H = odht.UnHashFn;"),"translated fixed-size codec");
  signature(codec,"pub type DefPathHashMap=odht::HashTableOwned<Config>;");
  const table=s.find(["odht","HashTable"]);
  need(table?.kind==="struct"&&table.owner.id==="odht"&&table.owner.registry==="odht-0.3.1"&&
    codec.find(["odht","HashTableOwned"])?.owner===table.owner,"shared odht dependency");
  const source=table.owner.packageTokens?.()??[];
  for(const method of [
    "pub struct HashTable<C:Config,D:Borrow<[u8]>>{",
    "pub unsafe fn from_raw_bytes_unchecked(data:&[u8])->HashTableOwned<C>",
    "pub fn raw_bytes(&self)->&[u8]",
    "pub fn from_raw_bytes(data:D)->Result<HashTable<C,D>,Box<dyn std::error::Error>>",
    "pub fn get(&self,key:&C::Key)->Option<C::Value>",
  ])need(includes(source,method),"odht API "+method);
  const config=ctx.link(codec,"rustc_hir/def_path_hash_map");
  const defs=definition(s,"DefPathToIndexMap","struct","rustc_hir_id::definitions");
  signature(defs,"pub before_parallel_alloc:DefPathHashMap,");
  signature(defs,"pub after_parallel_alloc:Option<FxHashMap<Hash64,LocalDefId>>,");
  const key=definition(s,"DefPathHash","struct","rustc_span::def_id");
  const value=s.find(["DefIndex"]);
  need(value?.owner===key&&value.indexType&&defs.find(["LocalDefId"])?.owner===key&&
    defs.find(["DefPathHashMap"])?.owner===codec,"definition index type");
  signature(key,"pub fn local_hash(&self)->Hash64{self.0.split().1}");
  signature(key,"pub local_def_index:DefIndex,");
  const {h,field}=translatedWord({...ctx,scope:defs},"Hash64");
  signature(h,"#[derive(Clone,Copy,PartialEq,Eq,Hash,PartialOrd,Ord,Default)]pub struct Hash64{inner:u64,}");
  need(key.find(["Hash64"])?.owner===h&&field==="inner","local hash order");
  const word=ctx.link(h);
  const input=s.find(["DefPathToIndexMap"])!;
  const brand=indexBrand(key.id+"::DefIndex");
  const mapping=ctx.contractType(input,`import type { Hash64 } from "${word}";
import type { WordMap, BorrowedOption } from "@rc2ts/host";
import type { DefPathHashMap } from "${config}";
type LocalDefId={local_def_index:number & ${brand}};
export interface DefPathToIndexMap<tcx>{
    before_parallel_alloc:DefPathHashMap;
    after_parallel_alloc:BorrowedOption<WordMap<Hash64,LocalDefId>>;
}
`);
  const encode=definition(s,"EncodeContext","struct","rustc_metadata::rmeta::encoder");
  const decode=definition(s,"BlobDecodeContext","struct","rustc_metadata::rmeta::decoder");
  signature(encode,"impl<'tcx>Encoder for EncodeContext<'tcx>{");
  signature(encode,"pub(super)local_defs_remapping:LocalDefsRemapping,");
  signature(encode.parent?.(),"fn map_index(&self,def_index:DefIndex)->DefIndex");
  signature(decode,"impl<'a> Decoder for BlobDecodeContext<'a>{forward_all_decoder_methods_to!(|self|self.opaque);}");
  signature(decode,"pub(crate)fn blob(&self)->&'a MetadataBlob");
  signature(decode,"pub(crate)fn bytes(&self)->&OwnedSlice");
  const ser=definition(s,"Encodable","trait","rustc_serialize::serialize");
  for(const name of ["Decodable","Decoder","Encoder"])definition(s,name,"trait",ser.id);
  signature(ser,"fn encode(&self,s:&mut S);");
  signature(ser,"fn decode(d:&mut D)->Self;");
  signature(ser,"fn emit_usize(&mut self,v:usize);");
  signature(ser,"fn emit_raw_bytes(&mut self,s:&[u8]);");
  signature(ser,"fn read_usize(&mut self)->usize;");
  signature(ser,"fn position(&self)->usize;");
  signature(ser,"fn read_raw_bytes(&mut self,len:usize)->&[u8];");
  ctx.provide(s,"api",`import type { Hash64 } from "${word}";
import { Config, type DefPathHashMap as Storage } from "${config}";
import { odht } from "@rc2ts/host";
import type { OwnedSlice } from "${owner}";
export { odht, byteRange, WordMap, BorrowedOption } from "@rc2ts/host";
export { type Option, panic } from "@rc2ts/compat";
export type DefIndex=number & ${brand};
export interface LocalDefId{local_def_index:DefIndex}
export interface DefPathHash{local_hash():Hash64}
export interface EncodeContext<tcx>{
    local_defs_remapping:{map_index(id:DefIndex):DefIndex};
    emit_usize(n:number):void;
    emit_raw_bytes(bytes:Uint8Array):void;
}
export interface BlobDecodeContext{
    read_usize():number;
    position():number;
    blob():{bytes():OwnedSlice};
    read_raw_bytes(n:number):Uint8Array;
}
export const DefPathHashMap:{from_raw_bytes_unchecked(bytes:Uint8Array):Storage}=odht.owned(new Config());
`);
  return {mapping,config,owner};
}

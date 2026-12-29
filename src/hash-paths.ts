import {basename,dirname,relative} from "node:path";
import {signature} from "./lint-handler";
import type {RecordIndex,RecordScope} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

// derive(StableHash) uses declaration order, including on targets where
// std::path::Components cannot produce Windows prefixes.
function tagOrdinals(owner:RecordScope){
  const derive=owner.derive?.("StableHash","stable_hash");
  need(derive?.id==="rustc_macros","stable hash derive");
  const src=derive.child("stable_hash");
  signature(src,"pub(crate) fn stable_hash_derive(s:synstructure::Structure<'_>)->proc_macro2::TokenStream{"+
    "stable_hash_derive_with_mode(s,StableHashMode::Normal)}");
  signature(src,"1..=256=>{for(discriminant,variant)in(0u8..).zip(s.variants()){"+
    "let pat=variant.pat();quote!{#pat=>#discriminant.stable_hash(__hcx,__hasher),}.to_tokens(&mut match_arms);}");
  const row=owner.source().implementations.map(d=>d.row).find(words=>words.includes("Path")&&
    words.includes("components")&&words.includes("StableHash")&&words.includes("Tag"));
  need(row,"tagged path hash");
  const start=row.indexOf("enum");
  need(start>=0&&row[start+1]==="Tag"&&row[start+2]==="{","tag enum");
  const tags=row.slice(start+3,row.indexOf("}",start+3)).filter(t=>t!==",");
  const required=["StartOfPath","PrefixVerbatim","PrefixVerbatimUNC","PrefixVerbatimDisk","PrefixDeviceNS",
    "PrefixUNC","PrefixDisk","RootDir","CurDir","ParentDir","Normal","EndOfPath"];
  need(required.length===tags.length&&required.every(t=>tags.includes(t)),"hash tags");
  return tags;
}

export function hashPaths(ctx:RecordIndex,owner:RecordScope,fp:RecordScope,bits:string){
  const tags=tagOrdinals(owner);
  const group=[
    `pub struct DummyStableHashCtxt;`,
    `impl StableHashCtxt for DummyStableHashCtxt {
    fn stable_hash_span(&mut self, _span: RawSpan, _hasher: &mut StableHasher) {
        panic!("method on dummy stable-hash context was unexpectedly called");
    }
    fn def_path_hash(&self, _def_id: RawDefId) -> Fingerprint {
        panic!("method on dummy stable-hash context was unexpectedly called");
    }
    fn stable_hash_controls(&self) -> StableHashControls {
        panic!("method on dummy stable-hash context was unexpectedly called");
    }
    fn assert_default_stable_hash_controls(&self, _msg: &str) {
        panic!("method on dummy stable-hash context was unexpectedly called");
    }
}`,
    `pub struct RawSpan(pub u64);`,
    `pub struct RawDefId(pub u32,pub u32);`,
    `impl<T1: StableHash, T2: StableHash> StableHash for (T1, T2) {
    fn stable_hash<Hcx: StableHashCtxt>(&self, hcx: &mut Hcx, hasher: &mut StableHasher) {
        let (ref _0, ref _1) = *self;
        _0.stable_hash(hcx, hasher);
        _1.stable_hash(hcx, hasher);
    }
}`,
    `impl<I: Idx> StableHash for bit_set::DenseBitSet<I> {
    fn stable_hash<Hcx: StableHashCtxt>(&self, _hcx: &mut Hcx, hasher: &mut StableHasher) {
        bit_set::DenseBitSet::stable_hash_inner(self, hasher);
    }
}`,
    `impl<R: Idx, C: Idx> StableHash for bit_set::BitMatrix<R, C> {
    fn stable_hash<Hcx: StableHashCtxt>(&self, _hcx: &mut Hcx, hasher: &mut StableHasher) {
        bit_set::BitMatrix::stable_hash_inner(self, hasher);
    }
}`,
    `impl StableHash for OsStr {
    fn stable_hash<Hcx: StableHashCtxt>(&self, hcx: &mut Hcx, hasher: &mut StableHasher) {
        self.as_encoded_bytes().stable_hash(hcx, hasher);
    }
}`,
    `impl StableHash for std::path::Path {
    fn stable_hash<Hcx: StableHashCtxt>(&self, hcx: &mut Hcx, hasher: &mut StableHasher) {
        use std::path::{Component, Prefix};
        #[derive(StableHash)]
        enum Tag { ${tags.join(',')}, }
        Tag::StartOfPath.stable_hash(hcx, hasher);
        for (i, component) in self.components().enumerate() {
            i.stable_hash(hcx, hasher);
            match component {
                Component::Prefix(prefix) => match prefix.kind() {
                    Prefix::Verbatim(os_str) => {
                        Tag::PrefixVerbatim.stable_hash(hcx, hasher);
                        os_str.stable_hash(hcx, hasher);
                    }
                    Prefix::VerbatimUNC(host, share) => {
                        Tag::PrefixVerbatimUNC.stable_hash(hcx, hasher);
                        host.stable_hash(hcx, hasher);
                        share.stable_hash(hcx, hasher);
                    }
                    Prefix::VerbatimDisk(letter) => {
                        Tag::PrefixVerbatimDisk.stable_hash(hcx, hasher);
                        letter.stable_hash(hcx, hasher);
                    }
                    Prefix::DeviceNS(os_str) => {
                        Tag::PrefixDeviceNS.stable_hash(hcx, hasher);
                        os_str.stable_hash(hcx, hasher);
                    }
                    Prefix::UNC(host, share) => {
                        Tag::PrefixUNC.stable_hash(hcx, hasher);
                        host.stable_hash(hcx, hasher);
                        share.stable_hash(hcx, hasher);
                    }
                    Prefix::Disk(letter) => {
                        Tag::PrefixDisk.stable_hash(hcx, hasher);
                        letter.stable_hash(hcx, hasher);
                    }
                },
                Component::RootDir => Tag::RootDir.stable_hash(hcx, hasher),
                Component::CurDir => Tag::CurDir.stable_hash(hcx, hasher),
                Component::ParentDir => Tag::ParentDir.stable_hash(hcx, hasher),
                Component::Normal(os_str) => {
                    Tag::Normal.stable_hash(hcx, hasher);
                    os_str.stable_hash(hcx, hasher);
                }
            }
        }
        Tag::EndOfPath.stable_hash(hcx, hasher);
    }
}`
  ];
  for(const part of group)signature(owner,part);
  const file=ctx.relative(owner),stem="./"+basename(owner.file,".rs");
  const rel=(dep:string)=>{
    const path=relative(dirname(file),dep);
    return path.startsWith(".")?path:"./"+path;
  };
  const ts=`import {bit_set,StableHashCtxt,StableHasher,StableHash,TagValue,OsStr,Path,Component,Prefix,usize,Idx,Fingerprint,StableHashControls,panic} from "${stem}.paths"
export class DummyStableHashCtxt implements StableHashCtxt{
    stable_hash_span(_span:RawSpan,_hasher:StableHasher){
        return panic("method on dummy stable-hash context was unexpectedly called")
    }
    def_path_hash(_def_id:RawDefId):Fingerprint{
        return panic("method on dummy stable-hash context was unexpectedly called")
    }
    stable_hash_controls():StableHashControls{
        return panic("method on dummy stable-hash context was unexpectedly called")
    }
    assert_default_stable_hash_controls(_msg:string){
        return panic("method on dummy stable-hash context was unexpectedly called")
    }
}
export type RawSpan=bigint
export type RawDefId=readonly [number,number]
export function Pair<T1 extends StableHash,T2 extends StableHash>(_0:T1,_1:T2){
    return {stable_hash_pair<Hcx extends StableHashCtxt>(hcx:Hcx,hasher:StableHasher){
        _0.stable_hash(hcx,hasher)
        _1.stable_hash(hcx,hasher)
    }}
}
export function DenseBitSet<I extends Idx,Hcx extends StableHashCtxt>(self:bit_set.DenseBitSet<I>,_hcx:Hcx,hasher:StableHasher){
    bit_set.DenseBitSet.stable_hash_inner(self,hasher)
}
export function BitMatrix<R extends Idx,C extends Idx,Hcx extends StableHashCtxt>(self:bit_set.BitMatrix<R,C>,_hcx:Hcx,hasher:StableHasher){
    bit_set.BitMatrix.stable_hash_inner(self,hasher)
}
export function stable_hash_os_str<Hcx extends StableHashCtxt>(self:OsStr,hcx:Hcx,hasher:StableHasher){
    self.as_encoded_bytes().stable_hash(hcx,hasher)
}
const Tag=TagValue(${JSON.stringify(tags)})
export function stable_hash_path<Hcx extends StableHashCtxt>(self:Path,hcx:Hcx,hasher:StableHasher){
    Tag.StartOfPath.stable_hash(hcx,hasher)
    let i=0
    for(const component of self.components()){
        usize(i++).stable_hash(hcx,hasher)
        switch(component.tag){
            case Component.Prefix:{
                const prefix=component.prefix.kind()
                switch(prefix.tag){
                    case Prefix.Verbatim:{
                        const {os_str}=prefix
                        Tag.PrefixVerbatim.stable_hash(hcx,hasher)
                        os_str.stable_hash(hcx,hasher)
                        break
                    }
                    case Prefix.VerbatimUNC:{
                        const {host,share}=prefix
                        Tag.PrefixVerbatimUNC.stable_hash(hcx,hasher)
                        host.stable_hash(hcx,hasher)
                        share.stable_hash(hcx,hasher)
                        break
                    }
                    case Prefix.VerbatimDisk:{
                        const {letter}=prefix
                        Tag.PrefixVerbatimDisk.stable_hash(hcx,hasher)
                        letter.stable_hash(hcx,hasher)
                        break
                    }
                    case Prefix.DeviceNS:{
                        const {os_str}=prefix
                        Tag.PrefixDeviceNS.stable_hash(hcx,hasher)
                        os_str.stable_hash(hcx,hasher)
                        break
                    }
                    case Prefix.UNC:{
                        const {host,share}=prefix
                        Tag.PrefixUNC.stable_hash(hcx,hasher)
                        host.stable_hash(hcx,hasher)
                        share.stable_hash(hcx,hasher)
                        break
                    }
                    case Prefix.Disk:{
                        const {letter}=prefix
                        Tag.PrefixDisk.stable_hash(hcx,hasher)
                        letter.stable_hash(hcx,hasher)
                        break
                    }
                }
                break
            }
            case Component.RootDir:Tag.RootDir.stable_hash(hcx,hasher);break
            case Component.CurDir:Tag.CurDir.stable_hash(hcx,hasher);break
            case Component.ParentDir:Tag.ParentDir.stable_hash(hcx,hasher);break
            case Component.Normal:{
                Tag.Normal.stable_hash(hcx,hasher)
                component.os_str.stable_hash(hcx,hasher)
            }
        }
    }
    Tag.EndOfPath.stable_hash(hcx,hasher)
}
`;
  checkSimilarity(owner.file+"#component hash",group.join("\n"),ts);
  ctx.provide(owner,"paths",`import {StableHasher} from "@rc2ts/hasher"
import * as bit_set from "${rel(bits)}"
import {impl as sets} from "${stem}.ops"
import type {StableHash,StableHashControls,StableHashCtxt} from "${stem}.elements"
export {bit_set,type StableHash,type StableHashControls,type StableHashCtxt,type StableHasher}
export type {Fingerprint} from "${rel(ctx.relative(fp))}"
export type Idx=number
export function panic(msg:string):never{throw Error(msg)}
export class TagByte{
    constructor(private value:number){}
    stable_hash(cx:StableHashCtxt,h:StableHasher){h.write_u8(this.value)}
}
export class Index{
    constructor(private value:number){}
    stable_hash(cx:StableHashCtxt,h:StableHasher){h.write_usize(this.value)}
}
export function usize(i:number){return new Index(i)}
class Bytes{
    constructor(private bytes:Uint8Array){}
    stable_hash(cx:StableHashCtxt,h:StableHasher){sets.StableHash_for_u8s(this.bytes,cx,h)}
}
export abstract class OsStr{
    constructor(readonly text:string){}
    as_encoded_bytes(){return new Bytes(new Uint8Array(Buffer.from(this.text)))}
    abstract stable_hash(cx:StableHashCtxt,h:StableHasher):void;
}
export enum Component{Prefix,RootDir,CurDir,ParentDir,Normal}
export enum Prefix{Verbatim,VerbatimUNC,VerbatimDisk,DeviceNS,UNC,Disk}
type Data={tag:Prefix.Verbatim|Prefix.DeviceNS,os_str:OsStr}|
          {tag:Prefix.Disk|Prefix.VerbatimDisk,letter:TagByte}|
          {tag:Prefix.UNC|Prefix.VerbatimUNC,host:OsStr,share:OsStr}
export class PrefixComponent{
    constructor(private value:Data){}
    kind(){return this.value}
}
export type Entry={tag:Component.Prefix,prefix:PrefixComponent}|{tag:Component.Normal,os_str:OsStr}|
          {tag:Component.RootDir|Component.CurDir|Component.ParentDir,os_str:null}
export interface Path{components():Entry[]}
import "${stem}.elements"
export function TagValue(tags:readonly ${JSON.stringify(tags)}){
    return {
${tags.map(t=>'        '+t+':new TagByte(tags.indexOf("'+t+'")),').join("\n")}
    }
}
`);
  ctx.provide(owner,"parts",ts);
}

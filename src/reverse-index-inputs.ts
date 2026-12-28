// The ordinal in a u16 dependency kind is the position after collecting
// all non-queries, then all queries. Check both macro transcribers.
import {definition} from "./expansion-bridge";
import {includes} from "./clock-inputs";
import {signature} from "./lint-handler";
import {attributes,type RecordIndex,type RecordScope} from "./record-index";
import {groupEnd,identifierToken} from "./rust";
import {need} from "./traversal-model";

function queryKinds(owner:RecordScope){
  signature(owner,"crate::queries::rustc_with_all_queries!{define_dep_nodes!}");
  signature(owner,`#[derive(Clone,Copy,Debug,PartialEq,Eq,Hash)]
    #[allow(non_camel_case_types)]#[repr(u16)]pub enum DepKind{
      $($(#[$nq_attr])* $nq_name,)* $($(#[$q_attr])* $q_name,)*
    }`);
  signature(owner,"pub(crate) const NUM_VARIANTS:usize=std::mem::variant_count::<DepKind>();");
  signature(owner,"pub const fn as_usize(&self)->usize{*self as usize}");
  const q=owner.parent?.()?.parent?.()?.child("queries");
  need(q,"query set");
  const def=q.find(["rustc_queries"])?.owner;
  need(def?.id==="rustc_macros","query macro crate");
  const parser=def.child("query");
  signature(parser,"non_query_stream.extend(quote!{#(#doc_comments)* #name,});");
  signature(parser,"query_stream.extend(quote!{#(#doc_comments)* fn #name(#key_ty) #return_ty {#modifiers_stream}});");
  signature(parser,"$macro!{queries{#query_stream}non_queries{#non_query_stream}}");
  const t=q.source().tokens,start=t.findIndex((x,i)=>x==="rustc_queries"&&t[i+1]==="!"&&t[i+2]==="{");
  need(start>=0,"query list");
  const bound=groupEnd(t,start+2)-1,non:string[]=[],queries:string[]=[];
  for(let i=start+3;i<bound;){
    const head=attributes(t,i);i=head.end;
    need(head.attrs.every(a=>a[2]==="doc"),"query attributes");
    const form=t[i++],name=t[i++];
    need(identifierToken(name),"query name");
    if(form==="non_query"){non.push(name);continue;}
    need(form==="query"&&t[i]==="(","expected query method");
    queries.push(name);
    i=groupEnd(t,i);
    while(i<bound&&t[i]!=="{")i=["(","["].includes(t[i])?groupEnd(t,i):i+1;
    need(i<bound,"expected query body");
    i=groupEnd(t,i);
  }
  const names=[...non,...queries];
  need(names.length<=65535&&new Set(names).size===names.length,"invalid DepKind");
  return names;
}

export function reverseInputs(ctx:RecordIndex,p:RecordScope,kinds:Set<string>){
  const s=ctx.scope;
  for(const name of ["Option","Vec","Some","None","Default","debug_assert_eq","panic","matches"])need(p.prelude(name),"graph prelude "+name);
  for(const name of ["test","should_panic","assert_eq","None","Some","vec","Vec","Default"])need(s.prelude(name),"test prelude "+name);
  const dep=definition(p,"DepNode","struct","rustc_middle::dep_graph::dep_node");
  definition(p,"DepKind","enum",dep.id);
  signature(dep,"#[derive(Clone,Copy,PartialEq,Eq,Hash)] pub struct DepNode{pub kind:DepKind,pub key_fingerprint:PackedFingerprint,}");
  // These are detached graph tests, with no compiler TLS. Only the second
  // formatting branch of Debug::fmt can be reached.
  signature(dep,`impl fmt::Debug for DepNode{
    fn fmt(&self,f:&mut fmt::Formatter<'_>)->fmt::Result{
      tls::with_opt(|opt_tcx|{
        if let Some(tcx)=opt_tcx && let Some(def_id)=self.extract_def_id(tcx){
          write!(f,"{:?}({})",self.kind,tcx.def_path_debug_str(def_id))?;
        } else {
          write!(f,"{:?}({})",self.kind,self.key_fingerprint)?;
        }
        Ok(())
      })
    }
  }`);
  const names=queryKinds(dep);
  const used=[...kinds].map(k=>{
    const i=names.indexOf(k);
    need(i>=0&&k!=="NUM_VARIANTS"&&k!=="__proto__","unknown query kind "+k);
    return k+":"+i;
  });
  const pair=definition(p,"Fingerprint","struct","rustc_data_structures::fingerprint");
  definition(p,"PackedFingerprint","struct",pair.id);
  definition(dep,"PackedFingerprint","struct",pair.id);
  signature(pair,"#[repr(packed)]#[derive(Eq,PartialEq,Ord,PartialOrd,Debug,Clone,Copy,Hash)]pub struct PackedFingerprint(Fingerprint);");
  signature(pair,"#[derive(Eq,PartialEq,Ord,PartialOrd,Debug,Clone,Copy)]#[repr(C)]pub struct Fingerprint(u64,u64);");
  const unhash=definition(p,"Unhasher","struct","rustc_data_structures::unhash");
  const words=ctx.load(pair);
  need(words&&["export const Fingerprint","impl.FromFingerprint_forPackedFingerprint =",
    "impl.Display_forPackedFingerprint =","impl.Hash_forFingerprint =","impl.FingerprintHasher_forUnhasher ="].every(k=>words.includes(k))
    &&ctx.load(unhash)?.includes("export class Unhasher implements Hasher"),"translated packed fingerprint");
  const map=p.find(["HashTable"]),entry=p.find(["Entry"]);
  need(map?.kind==="struct"&&map.owner.id==="hashbrown::table"&&map.owner.registry==="hashbrown-0.17.2"&&
    entry?.owner===map.owner&&entry.kind==="enum","expected hashbrown table");
  const tokens=map.owner.packageTokens?.()??[];
  for(const method of ["pub fn with_capacity(capacity:usize)->Self",
    "pub fn find(&self,hash:u64,eq:impl FnMut(&T)->bool)->Option<&T>",
    "pub fn entry(&mut self,hash:u64,eq:impl FnMut(&T)->bool,hasher:impl Fn(&T)->u64,)->Entry<'_,T,A>",
    "pub fn insert(self,value:T)->OccupiedEntry<'a,T,A>{ match self{Entry::Occupied(mut entry)=>{*entry.get_mut()=value;entry} Entry::Vacant(entry)=>entry.insert(value),}}"])
    need(includes(tokens,method),"hash table "+method);
  need(p.find(["OnceLock"])?.external==="std::sync::once_lock::OnceLock","synchronous OnceLock");
  signature(p,"use std::hash::{BuildHasher,BuildHasherDefault};");
  definition(p,"IndexSlice","struct","rustc_index::slice");
  definition(p,"IndexVec","struct","rustc_index::vec");
  signature(p,"struct EdgeHeader{repr:usize,num_edges:u32,}");
  const index=p.find(["SerializedDepNodeIndex"]);
  need(index?.owner===p&&index.indexType&&index.indexMax&&Number(index.indexMax.replaceAll("_",""))<=0x7fffffff,
    "expected bounded index");
  const profiler=definition(p,"SelfProfilerRef","struct","rustc_data_structures::profiling");
  signature(profiler,"pub fn generic_activity(&self,event_label:&'static str)->TimingGuard<'_>");
  const fp=ctx.link(pair),uh=ctx.link(unhash);
  ctx.provide(p,"api",`
import {impl, type PackedFingerprint} from "${fp}";
import {Unhasher} from "${uh}";
import {newtype_index,type Index} from "@rc2ts/collections";
export {HashTable,should_panic,panic} from "@rc2ts/linked";
export {OnceLock} from "@rc2ts/collections";
export {Some,None,type Option,assert_eq,debug_assert_eq} from "@rc2ts/compat";
export {Unhasher,impl};
export {Fingerprint,type PackedFingerprint} from "${fp}";
export type Vec<T>=T[];
export type usize=number;
export type u32=number;
export type u8=number;
export type u64=bigint;
export type EdgeHeader={repr:bigint;num_edges:u32};
export type IndexVec<K extends number,T>=T[];
export type IndexSlice<K extends number,T>=readonly T[];
export type SerializedDepNodeIndex=Index<"SerializedDepNodeIndex">;
export const SerializedDepNodeIndex=newtype_index<SerializedDepNodeIndex>(${index.indexMax});
export interface SelfProfilerRef{ generic_activity(name:string):{drop():void} }
export class DepNode{constructor(readonly kind:DepKind,readonly key_fingerprint:PackedFingerprint){}}
export const DepKind={${used.join(",")},NUM_VARIANTS:${names.length}} as const
export type DepKind=${[...kinds].map(k=>names.indexOf(k)).join("|")}
export function eq(a:PackedFingerprint,b:PackedFingerprint){
    return a._0._0===b._0._0&&a._0._1===b._0._1;
}
export function rangeSlice<T>(data:T[],start:number,end:number){
    if(start<0||end<start||end>data.length)throw RangeError("invalid node range");
    return data.slice(start,end);
}
export function expect<T>(value:T|null,message:string){
    if(value===null)throw Error(message);
    return value;
}
export class BuildHasherDefault{
    static default(make:typeof Unhasher){return new BuildHasherDefault(make);}
    constructor(private source:typeof Unhasher){}
    hash_one(value:PackedFingerprint){
        const hasher=this.source.default();
        impl.Hash_forFingerprint(value._0,impl.specialized(hasher));
        return hasher.finish();
    }
}
class Text {
    text="";
    write_str(s:string):import("@rc2ts/compat").fmt.Result{this.text+=s;return {ok:true,value:undefined};}
}
export function debug_node(node:DepNode){
    const display=new Text();
    impl.Display_forPackedFingerprint(node.key_fingerprint,display);
    return names.at(node.kind)!+"("+display.text+")";
}
export const names:readonly string[]=${JSON.stringify(names)}
`);
}

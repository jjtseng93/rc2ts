import {basename} from "node:path";
import {definition} from "./expansion-bridge";
import {stableHashBackend} from "./hash-encoder";
import {signature} from "./lint-handler";
import {find,same} from "./query-contract";
import {decl} from "./receiver-types";
import type {RecordIndex,RecordScope} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {read,print} from "./choice-head";

// Use Hash<str> (prefix-free UTF-8), not StableHash<str>. The registered
// SipHasher is the external implementation; the 128-bit conversion is
// provided by the translated FromStableHash for Fingerprint.
function fingerprintHash(ctx:RecordIndex,owner:RecordScope){
    const fp=definition(owner,"Fingerprint","struct","rustc_data_structures::fingerprint");
    const stable=definition(owner,"StableOrd","trait","rustc_data_structures::stable_hash");
    stableHashBackend(owner);
    need(owner.find(["Hash"])?.external==="core::hash::Hash","standard string hashing");
    signature(stable,`pub trait StableOrd:Ord{const CAN_USE_UNSTABLE_SORT:bool;
        const THIS_IMPLEMENTATION_HAS_BEEN_TRIPLE_CHECKED:();}`);
    signature(fp,"pub struct Fingerprint(u64,u64);");
    need(ctx.load(fp)?.includes("impl.FromStableHash_forFingerprint ="),"fingerprint conversion");
    return ctx.provide(stable,"fp",`import {StableHasher as Backend} from "@rc2ts/hasher";
import {type Fingerprint,impl} from "${ctx.link(fp)}";
import {StableHasherHash} from "./${basename(fp.file,".rs")}.api";
export type {Fingerprint};
export type StableOrd={
    CAN_USE_UNSTABLE_SORT:boolean;
    THIS_IMPLEMENTATION_HAS_BEEN_TRIPLE_CHECKED:null;
};
const conversion={
    from(words:[bigint,bigint]){
        return impl.FromStableHash_forFingerprint.from(new StableHasherHash(words));
    }
};
export class StableHasher {
    readonly state = Backend.new();
    static new(){return new StableHasher();}
    finish(){return this.state.finish(conversion);}
}
export function Hash(text:string,hasher:StableHasher){
    if(!text.isWellFormed())throw TypeError("invalid str");
    hasher.state.write(Buffer.from(text));
    hasher.state.write_u8(255);
}
`);
}

function artifactKey(ctx:RecordIndex,owner:RecordScope,key:string){
    const api=fingerprintHash(ctx,owner);
    const uses=`use std::hash::Hash;
use rustc_data_structures::fingerprint::Fingerprint;
use rustc_data_structures::stable_hash::{StableHasher,StableOrd};`;
    const record="pub struct WorkProductId{hash:Fingerprint,}";
    signature(owner,"#[derive(Clone,Copy,Debug,PartialEq,Eq,PartialOrd,Ord,Hash)]#[derive(Encodable,Decodable,StableHash)]"+record);
    const id=`impl WorkProductId{pub fn ${key}(cgu_name:&str)->WorkProductId{
        let mut hasher=StableHasher::new();cgu_name.hash(&mut hasher);WorkProductId{hash:hasher.finish()}
    }}`;
    const ord=`impl StableOrd for WorkProductId{
        const CAN_USE_UNSTABLE_SORT:bool=true;
        const THIS_IMPLEMENTATION_HAS_BEEN_TRIPLE_CHECKED:()=();
    }`;
    signature(owner,id);
    signature(owner,ord);
    const ts=`import {Hash,StableHasher,StableOrd,Fingerprint} from "${api}";
export type WorkProductId={hash:Fingerprint,}
export const WorkProductId={
    ${key}(cgu_name:string):WorkProductId{
        let hasher=StableHasher.new();
        Hash(cgu_name,hasher);
        return {hash:hasher.finish()}
    }
}
export const StableOrd_forWorkProductId:StableOrd={
    CAN_USE_UNSTABLE_SORT:true,
    THIS_IMPLEMENTATION_HAS_BEEN_TRIPLE_CHECKED:null,
}
`;
    checkSimilarity(owner.id,uses+record+id+ord,ts);
    return ctx.provide(owner,"key",ts);
}

function sessionPath(ctx:RecordIndex,name:string){
    const s=ctx.scope,b=find(s,name);
    same(s,"crate::persist::fs::"+name,b);
    same(b.owner,"IncrCompSession",find(s,"IncrCompSession"));
    const row=decl(b).row;
    const a=read(row,`pub fn @join(@session:&IncrCompSession,@file:&str)->PathBuf{
        @session.new_session_directory.join(@file)
    }`);
    const path=ctx.relative(s,"api");
    const code=`import {IncrCompSession,PathBuf} from "${path}"
`+print(a,`export function @join(@session:IncrCompSession,@file:string):PathBuf{
    return @session.new_session_directory.join(@file)
}
`);
    checkSimilarity(b.owner.id,"use rustc_middle::dep_graph::IncrCompSession;use std::path::PathBuf;"+row.join(" "),code);
    ctx.provide(b.owner,"path",code);
    return ctx.relative(b.owner,"path");
}

export function artifactInputs(ctx:RecordIndex,join:string,key:string,warning:string){
    const s=ctx.scope;
    need(s.find(["debug"])?.owner.id==="tracing::macros"&&s.find(["Path"])?.owner.id==="std::path","tracing and path inputs");
    const map=definition(s,"UnordMap","struct","rustc_data_structures::unord");
    signature(map,"pub struct UnordMap<K:Eq+Hash,V>{inner:FxHashMap<K,V>,}");
    signature(map,"pub fn insert(&mut self,k:K,v:V)->Option<V>");
    signature(map,`pub fn to_sorted_stable_ord(&self)->Vec<(&K,&V)>where K:StableCompare,{
        let mut items:Vec<_>=self.inner.iter().collect();
        items.sort_unstable_by(|(a,_),(b,_)|a.stable_cmp(*b));items}`);
    const session=definition(s,"Session","struct","rustc_session::session");
    signature(session,"pub opts:config::Options,");
    signature(session,"pub fn dcx(&self)->DiagCtxtHandle<'_>");
    signature(session.parent?.()?.child("options"),"incremental:Option<PathBuf>[UNTRACKED],");
    signature(find(session,"DiagCtxtHandle").owner,"pub fn emit_warn(self,warning:impl Diagnostic<'a>)");
    const cache=definition(s,"IncrCompSession","struct","rustc_middle::dep_graph");
    signature(cache,"pub new_session_directory:flock::LockedDir,pub new_work_products:WorkProductMap,");
    signature(find(cache,"flock::LockedDir").owner,"impl Deref for LockedDir{type Target=Path;fn deref(&self)->&Path{&self.dir}}");
    const product=definition(s,"WorkProduct","struct",cache.id+"::graph");
    signature(product,"pub struct WorkProduct{pub cgu_name:String,pub saved_files:UnordMap<String,String>,}");
    signature(product,"pub type WorkProductMap=UnordMap<WorkProductId,WorkProduct>;");
    same(product,"UnordMap",find(s,"UnordMap"));
    same(product,"WorkProductId",find(s,"WorkProductId"));
    const node=definition(s,"WorkProductId","struct",cache.id+"::dep_node");
    const fs=definition(s,"link_or_copy","fn","rustc_fs_util");
    need(ctx.load(fs)?.includes("export function link_or_copy<"),"missing link operation");
    const diag=definition(s,"diagnostics::"+warning,"struct","rustc_incremental::diagnostics");
    const message="error copying object file \`{$from}\` to incremental directory as \`{$to}\`: {$err}";
    signature(diag,`#[derive(Diagnostic)]#[diag(${JSON.stringify(message)})]
        pub(crate) struct ${warning}<'a>{pub from:&'a Path,pub to:&'a Path,pub err:std::io::Error,}`);
    need(ctx.load(diag)?.includes("export interface "+warning+"<"),"diagnostic payload");
    const input=artifactKey(ctx,node,key);
    const path=sessionPath(ctx,join);
    ctx.provide(s,"api",`import {WorkProductId,StableOrd_forWorkProductId} from "${input}";
import type * as messages from "${ctx.link(diag)}";
import {Path} from "@rc2ts/fs";
export {Path,WorkProductId};
export {assert,Pair} from "@rc2ts/compat";
export {debug} from "@rc2ts/flow";
export type PathBuf=Path;
export class LockedDir {
    constructor(readonly text:string){}
    join(file:string){return new Path(Path.join(this.text,file));}
}
export class UnordMap{
    readonly #data=new Map<string,string>();
    static default(){return new UnordMap();}
    get(key:string){return this.#data.get(key)??null;}
    insert(key:string,value:string){
        const old=this.get(key);
        this.#data.set(key,value);
        return old;
    }
}
export interface WorkProduct { cgu_name:string; saved_files:UnordMap }
function bits(id:WorkProductId){return (id.hash._0<<64n)|id.hash._1;}
function comparePair(a:[WorkProductId,WorkProduct],b:[WorkProductId,WorkProduct]){
    const x=bits(a[0]),y=bits(b[0]);
    return x<y?-1:x>y?1:0;
}
export class WorkProductMap{
    readonly #data=new Map<bigint,[WorkProductId,WorkProduct]>();
    insert(key:WorkProductId,value:WorkProduct){
        const old=this.get(key);
        this.#data.set(bits(key),[key,value]);
        return old;
    }
    get(key:WorkProductId){return this.#data.get(bits(key))?.[1]??null;}
    to_sorted_stable_ord(){
        if(!StableOrd_forWorkProductId.CAN_USE_UNSTABLE_SORT)throw Error("expected stable order");
        const pairs=Array.from(this.#data.values());
        pairs.sort(comparePair);
        return pairs;
    }
}
export interface IncrCompSession {new_session_directory:LockedDir;new_work_products:WorkProductMap}
export interface Session {
    opts:{incremental:PathBuf|null};
    dcx():{emit_warn(message:ReturnType<typeof diagnostics.${warning}>):void};
}
// Project the same fields with the concrete host representations in place of opaque sysroot handles.
type Payload = {[K in keyof messages.${warning}<unknown>]:K extends "err"?Error:Path};
export const diagnostics={
    ${warning}(data:{from:Path,to:Path,err:Error}){
        const payload:Payload=data;
        return {kind:"${warning}",message:${JSON.stringify(message)},payload};
    }
};
`);
    return {link:ctx.link(fs),join:path};
}

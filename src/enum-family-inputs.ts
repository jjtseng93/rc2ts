import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import type {parseTable} from "./enum-parse-table";
import {need} from "./traversal-model";

export function enumInputs(ctx:RecordIndex,{n,spec,table}:ReturnType<typeof parseTable>){
  const s=ctx.scope;
  for(const [key,path] of [["Hash","core::hash::Hash"],["Hasher","core::hash::Hasher"],["fmt","alloc::fmt"],
    ["fmt::Display","core::fmt::Display"],["fmt::Formatter","core::fmt::Formatter"],["fmt::Result","core::fmt::Result"]])
    need(s.find(key.split("::"))?.external===path,"enum trait "+key);
  const stable=definition(s,"StableHash","trait","rustc_data_structures::stable_hash");
  definition(s,"StableHashCtxt","trait",stable.id);
  definition(s,"StableOrd","trait",stable.id);
  signature(stable,"pub trait StableHash{fn stable_hash<Hcx:StableHashCtxt>(&self,hcx:&mut Hcx,hasher:&mut StableHasher);}");
  signature(stable,"fn stable_hash_controls(&self)->StableHashControls;");
  signature(stable,`pub trait StableOrd:Ord{const CAN_USE_UNSTABLE_SORT:bool;const THIS_IMPLEMENTATION_HAS_BEEN_TRIPLE_CHECKED:();}`);
  const hasher=s.find(["StableHasher"]);
  need(hasher?.owner.registry&&hasher.fixedAlias&&hasher.owner.id==="rustc_stable_hash::hashers"&&
    hasher.name==="StableSipHasher128","stable hasher alias");
  const packageItems=hasher.owner.parent?.()?.packageTokens?.();
  need(hasher.owner.registry.startsWith("rustc-stable-hash-")&&packageItems?.some((t,i)=>t==="type"&&
    packageItems.slice(i,i+9).join("")==="typeStableSipHasher128=super::StableHasher<SipHasher128>"),"stable hash input type");
  definition(s,"Symbol","struct","rustc_span::symbol");
  need(["bool","str","u8","u32","usize"].every(k=>s.primitive(k))&&
    ["Eq","Vec","Ord","PartialOrd","PartialEq","assert","panic","format","matches","write"].every(k=>s.prelude(k)),"table builtins");
  const diag=s.macro(["rustc_error_messages","into_diag_arg_using_display"])?.owner;
  need(diag?.id==="rustc_error_messages::diagnostic_impls"&&
    ctx.load(diag)?.includes("export function into_diag_arg_using_display<T extends fmt.Display | Edition>()"),"diagnostic trait provider");
  ctx.link(diag);
  const keys=(flag:boolean)=>[...table.cases.values()].filter(v=>!!v.fields===flag).map(v=>JSON.stringify(v.name)).join("|");
  need(keys(false)&&keys(true),"mixed table");
  // The row type retains payload-dependent arity. Only the checked table
  // expansion can construct a value, so its identity is unique per pattern.
  ctx.provide(s,"api",`export {Ordering,Result,Some,str,type Optional as Option,type Vec,type bool} from "@rc2ts/collections";
export {assert,write} from "@rc2ts/compat";
export {${n.error}} from "${spec}";
export {into_diag_arg_using_display} from "${ctx.relative(diag)}";
export type Row=readonly [${keys(false)},string] | readonly [${keys(true)},{readonly ${n.field}:boolean},string];
import type {fmt} from "@rc2ts/compat";
import {Ok} from "@rc2ts/compat";
export namespace std {export namespace fmt {
    export type Formatter=import("@rc2ts/compat").fmt.Formatter;
    export type Result=import("@rc2ts/compat").fmt.Result;
}}
export interface Hasher {write(s:Uint8Array):void;write_u8(n:number):void;write_u32(n:number):void;}
export type StableHasher=Hasher;
export interface StableHashCtxt {stable_hash_controls():unknown}
export type Symbol=string;
export class Writer{out="";write_str(text:string){this.out+=text;return Ok(undefined)}}
export function display<T>(value:T,write:(v:T,f:fmt.Formatter)=>fmt.Result){
    const out=new Writer();
    const result=write(value,out);
    if(!result.ok)throw result.error;
    return out.out;
}
export type u8=number;
export function u8(value:number){
    if(!Number.isInteger(value)||value<0||value>255)throw RangeError("invalid byte");
    return value;
}
export function as_bytes(value:string){return new Uint8Array(Buffer.from(value))}
export const u32={from_be_bytes(bytes:Uint8Array){
    if(bytes.length!==4)throw RangeError("invalid u32 byte width");
    return (bytes[0]*0x1000000+bytes[1]*0x10000+bytes[2]*256+bytes[3]);
}};
export function panic(message:string):never{throw Error(message)}
export function matches(value:number,...keys:number[]){return keys.includes(value)}
export function match<T extends boolean|number>(value:number,...arms:(number[]|T)[]):T{
    for(let i=0;i<arms.length;i+=2){
        const k=arms[i],v=arms[i+1];
        if(!Array.isArray(k))return k;
        if(k.includes(value)&&!Array.isArray(v))return v;
    }
    throw Error("non-exhaustive match");
}

export function tags<T extends number>(values:Record<string,string|T>){
 const out=new Map<string,T>();
 for(const [key,value] of Object.entries(values))if(typeof value==="number")out.set(key,value);
 return out;
}
`);
}

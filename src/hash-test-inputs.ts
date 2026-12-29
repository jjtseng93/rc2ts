import {definition} from "./expansion-bridge";
import {stableHashBackend} from "./hash-encoder";
import {hashPaths} from "./hash-paths";
import {hashPrimitive,hashSequences} from "./hash-sequences";
import {hashWords} from "./hash-words";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

export const integerCases=["u16","u32","u64","u128","i16","i32","i64","i128"];

export function hashTestInputs(ctx:RecordIndex){
  const s=ctx.scope,owner=s.parent?.();
  need(owner,"glob source");
  const fp=definition(owner,"Fingerprint","struct","rustc_data_structures::fingerprint");
  const word=definition(owner,"Hash128","struct","rustc_hashes");
  const set=definition(s,"rustc_index::bit_set::DenseBitSet","struct","rustc_index::bit_set");
  definition(s,"rustc_index::bit_set::BitMatrix","struct",set.id);
  definition(owner,"bit_set::DenseBitSet","struct",set.id);
  definition(owner,"bit_set::BitMatrix","struct",set.id);
  need(ctx.load(word)?.includes("impl.FromStableHash_forHash128 =")&&ctx.load(fp)?.includes("impl.FromStableHash_forFingerprint ="),
    "stable hash word conversions");
  stableHashBackend(owner);
  // Check each integer expansion before dispatching the corresponding
  // host primitive write. There is no path through JS Number for wide values.
  for(const width of [...integerCases,"isize"])hashPrimitive(owner,width);
  const bits=hashWords(ctx,set);
  const sequence=hashSequences(ctx,owner);
  hashPaths(ctx,owner,fp,bits);
  ctx.provide(s,"api",`import {type Hash128 as Hash,impl} from "${ctx.relative(word)}"
export type Hash128=Hash
import {SipHasher128Hash} from "${ctx.relative(word,'api')}"
import {StableHasher,hashInteger} from "@rc2ts/hasher"
import {DenseBitSet,BitMatrix} from "${bits}"
import * as parts from "${ctx.relative(owner,'parts')}"
import {Pair} from "${ctx.relative(owner,'parts')}"
import {Component,OsStr,type Entry} from "${ctx.relative(owner,'paths')}"
import type {StableHashCtxt,StableHashControls} from "${sequence.elements}"
export {StableHasher,DenseBitSet,BitMatrix,type StableHashCtxt,type StableHashControls}
export {DummyStableHashCtxt,type RawSpan,type RawDefId} from "${ctx.relative(owner,'parts')}"
export type {Fingerprint} from "${ctx.relative(fp)}"
export type str=string
export type usize=number
export type u64=number|bigint
export function panic():never{throw Error("explicit panic")}
export const Hash128={
    from(words:[bigint,bigint]){
        return impl.FromStableHash_forHash128.from(new SipHasher128Hash(words))
    }
}
interface Receives{stable_hash(cx:StableHashCtxt,h:StableHasher):void}
export type StableHash=Receives|ReturnType<typeof pair>|DenseBitSet<number>|BitMatrix<number,number>
export const StableHash={
    stable_hash(value:StableHash,cx:StableHashCtxt,h:StableHasher){
        if(value instanceof DenseBitSet)parts.DenseBitSet(value,cx,h)
        else if(value instanceof BitMatrix)parts.BitMatrix(value,cx,h)
        else if("stable_hash_pair" in value) value.stable_hash_pair(cx,h)
        else value.stable_hash(cx,h)
    }
}
export class Int{
    readonly MAX:bigint
    constructor(readonly name:string,readonly bits:number,readonly signed:boolean,private value=0n){
        this.MAX=(1n<<BigInt(bits-Number(signed)))-1n
    }
    cast(v:number|bigint){
        const n=BigInt(v)
        return new Int(this.name,this.bits,this.signed,this.signed?BigInt.asIntN(this.bits,n):BigInt.asUintN(this.bits,n))
    }
    stable_hash(cx:StableHashCtxt,h:StableHasher){
        hashInteger(h,this.value,this.bits,this.signed,this.name==="isize")
    }
}
export function isize(v:u64){return new Int("isize",64,true).cast(v)}
export function pair(a:Int,b:Int){return Pair(a,b)}
export function stringify(t:Int){return t.name}
${integerCases.map(t=>'export const '+t+'=new Int("'+t+'",'+t.slice(1)+','+(t[0]==="i")+')').join("\n")}
class Text extends OsStr{
    stable_hash(cx:StableHashCtxt,h:StableHasher){parts.stable_hash_os_str(this,cx,h)}
}
export class Path{
    constructor(private readonly rows:Entry[]){}
    static new(path:string){
        const rows:Entry[]=[]
        if(path.startsWith("/"))rows.push({tag:Component.RootDir,os_str:null})
        if(path==="."||path.startsWith("./"))rows.push({tag:Component.CurDir,os_str:null})
        for(const p of path.split("/")){
            if(!p||p===".")continue
            if(p==="..")rows.push({tag:Component.ParentDir,os_str:null})
            else rows.push({tag:Component.Normal,os_str:new Text(p)})
        }
        return new Path(rows)
    }
    components(){return this.rows}
    stable_hash(cx:StableHashCtxt,h:StableHasher){parts.stable_hash_path(this,cx,h)}
}
type Eq=Hash128|DenseBitSet<number>|BitMatrix<number,number>
export function assert_ne(a:Eq,b:Eq,fmt="assertion failed",arg?:string|u64,v?:u64){
    if(a instanceof DenseBitSet&&b instanceof DenseBitSet){
        if(a.domain_size!==b.domain_size)return
        for(let i=0;i<a.words.length;i++)if(a.words.at(i)!==b.words.at(i))return
    }else if(a instanceof BitMatrix&&b instanceof BitMatrix){
        if(a.num_rows!==b.num_rows||a.num_columns!==b.num_columns)return
        for(let i=0;i<a.words.length;i++)if(a.words.at(i)!==b.words.at(i))return
    }else if("inner" in a&&"inner" in b&&a.inner!==b.inner)return
    throw Error(fmt.replace("{}",String(arg)).replace("{a}",String(arg)).replace("{b}",String(v)))
}
`);
  return ctx.relative(s,"api");
}

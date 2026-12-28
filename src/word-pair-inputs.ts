// A primitive trait invocation is compiled from the selected macro body,
// not from a substitute hash or a request to a host digest function.
import {basename} from "node:path";
import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import type {RecordScope,RecordIndex} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

export function intTraits(ctx:RecordIndex,owner:RecordScope,width:"u64"|"u128"="u64"){
  const wide=width==="u128",api=wide?width:"api",key=wide?width+".int":"int";
  const {tokens,macros}=owner.source();
  const at=tokens.findIndex((x,i)=>x==="!"&&tokens[i+1]==="("&&tokens[i+2]===width&&tokens[i+3]===","&&tokens[i+4]==="write_"+width&&tokens[i+5]===")"&&tokens[i+6]===";");
  const m=macros.get(tokens[at-1]),a:Capture={};
  need(m&&tokens.indexOf(m[2])<at&&tokens.filter((t,i)=>t===m[2]&&tokens[i-2]==="macro_rules").length===1,"one matching integer expansion");
  const body=`impl StableHash for $@ty {
    #[inline] fn stable_hash<Hcx>(&self,_:&mut Hcx,hasher:&mut StableHasher){hasher.$@method(*self);}
  }
  impl StableOrd for $@ty{
    const CAN_USE_UNSTABLE_SORT:bool=true;
    const THIS_IMPLEMENTATION_HAS_BEEN_TRIPLE_CHECKED:()=();
  }`;
  requireShape(m,`macro_rules! @name{($@ty:ty,$@method:ident)=>{${body}};}`,a);
  need(a.ty!==a.method&&owner.primitive(width),"distinct expansion slots");
  const rust=body.replaceAll("$@ty",tokens[at+2]).replaceAll("$@method",tokens[at+4]);
  const stem=basename(owner.file,".rs");
  const ts=`import type { StableHasher } from "./${stem}.${api}"
export const StableHash = {
    stable_hash<Hcx>(self: bigint, _: Hcx, hasher: StableHasher) {
        hasher.${tokens[at+4]}(self)
    }
}
export namespace StableOrd {
    export const CAN_USE_UNSTABLE_SORT: boolean = true;
    export const THIS_IMPLEMENTATION_HAS_BEEN_TRIPLE_CHECKED: void = undefined;
}
`;
  const report=checkSimilarity(owner.id+"::"+width,rust,ts);
  let types="export interface StableHasher { "+tokens[at+4]+"(value: bigint): void }\n";
  if(wide)types+='export type StableHashCtxt = object;\nexport { StableHash } from "./'+stem+'.'+key+'";\n';
  ctx.provide(owner,api,types);
  ctx.provide(owner,key,ts);
  return {rust,ts,report,spec:ctx.relative(owner,wide?api:key)};
}
export function translatedWord(ctx:RecordIndex,word:string){
  const s=ctx.scope;
  const h=definition(s,word,"struct","rustc_hashes");
  const hashes=ctx.load(h);
  need(hashes&&hashes.includes("export const "+word+" = impl."+word+"({")&&hashes.includes("new(n: u64): "+word+" {")&&
    hashes.includes("as_u64(self): u64 { return self."),"translated integer record");
  const field=/as_u64\(self\): u64 \{ return self\.(\w+) \}/.exec(hashes)?.[1];
  need(field&&hashes.includes("export type "+word+" = { "+field+": u64, }"),"word copy field");
  return {h,field};
}
export function pairInputs(ctx:RecordIndex,word:string){
  const s=ctx.scope,{h,field}=translatedWord(ctx,word);
  const u=definition(s,"crate::unhash::Unhasher","struct","rustc_data_structures::unhash");
  need(ctx.load(u)?.includes("export class Unhasher implements Hasher"),"translated unaligned key hasher");
  const owner=definition(s,"StableHash","trait","rustc_data_structures::stable_hash");
  definition(s,"StableHashCtxt","trait",owner.id);
  for(const [name,actual,kind] of [["FromStableHash","FromStableHash","trait"],["StableHasher","StableSipHasher128","type"],["StableHasherHash","SipHasher128Hash","struct"]]){
    const b=s.find([name]);
    need(b?.kind===kind&&b.name===actual&&b.owner.registry?.startsWith("rustc-stable-hash-")&&
      b.owner.id.startsWith("rustc_stable_hash::"),"stable hash source "+name);
    if(name==="StableHasher"){
      const row=b.owner.parent?.()?.packageTokens?.();
      need(row?.some((t,i)=>t==="type"&&row.slice(i,i+9).join("")==="typeStableSipHasher128=super::StableHasher<SipHasher128>"),"stable hasher type");
    }
  }
  for(const name of ["Hash","Hasher"])need(s.find([name])?.external==="core::hash::"+name,"standard hash trait");
  for(const name of ["Display","Formatter","Result"])
    need(s.find(["std","fmt",name])?.external==="core::fmt::"+name,"standard format "+name);
  const codec="rustc_serialize::serialize";
  for(const name of ["Encodable","Decodable"])definition(s,name,"trait",codec);
  signature(definition(s,"Encoder","trait",codec),"fn emit_raw_bytes(&mut self,s:&[u8]);");
  signature(definition(s,"Decoder","trait",codec),"fn read_raw_bytes(&mut self,len:usize)->&[u8];");
  return {field,wordPath:ctx.link(h),unhash:ctx.link(u),hashApi:ctx.relative(h,"api"),stable:intTraits(ctx,owner)};
}

// Trait selection lives at the JS/TS boundary. All branch implementations,
// including the blanket method and specialization, remain in the caller.
export function pairApi(m:Capture,sigs:string[],source:ReturnType<typeof pairInputs>){
  const {name,component,word,packed,dispatch,write,get,stem}=m;
  return `import type { ${name}, ${component}, ${packed}, ${dispatch} } from "./${stem}";
import type { ${word} } from "${source.wordPath}";
import { Unhasher } from "${source.unhash}";
import { SipHasher128Hash as StableHasherHash } from "${source.hashApi}";
import type { Bytes, U64 as u64, U128 as u128, unsigned_fmt as fmt } from "@rc2ts/host";
export { Bytes, U64 as u64, U128 as u128, unsigned_fmt as fmt, format_hex_pair as format, write_hex_pair as write } from "@rc2ts/host";
export { StableHasherHash };
export interface Writer { write_u64(n: u64): void }
export type StableHasher = Writer;
export type StableHashCtxt = object;
export interface Encoder { emit_raw_bytes(s: Bytes): void }
export interface Decoder { read_raw_bytes(len: bigint): Bytes }
type Display<T> = { fmt(self: T, formatter: fmt.Formatter): fmt.Result };
type Encodable<T> = { encode<E extends Encoder>(self: T, s: E): void };
type Decodable<T> = { decode<D extends Decoder>(d: D): T };
class Table {
    declare ${component}_for${word}: (self: ${word}) => u64;
    declare ${component}_for_u64: (self: u64) => u64;
    declare Display_for${name}: Display<${name}>["fmt"];
    declare Display_for${packed}: Display<${packed}>["fmt"];
    declare Hash_for${name}: <H extends Hasher>(self: ${name}, state: H) => void;
    declare ${dispatch}_forH: ${dispatch}<Writer>["${write}"];
    declare ${dispatch}_forUnhasher: ${dispatch}<Unhasher>["${write}"];
    declare FromStableHash_for${name}: { readonly Hash: typeof StableHasherHash; from(input: StableHasherHash): ${name} };
    declare StableHash_for${name}: { stable_hash<C extends StableHashCtxt>(self: ${name}, hcx: C, hasher: StableHasher): void };
    declare Encodable_for${name}: Encodable<${name}>["encode"];
    declare Decodable_for${name}: Decodable<${name}>["decode"];
    declare Encodable_for${packed}: Encodable<${packed}>["encode"];
    declare Decodable_for${packed}: Decodable<${packed}>["decode"];
    declare From${name}_for${packed}: (value: ${name}) => ${packed};
    declare From${packed}_for${name}: (value: ${packed}) => ${name};
    ${name}(methods: {
${sigs.map(line=>"        "+line+";").join("\n")}
    }) {
        Object.freeze(methods);
        return methods;
    }
    specialized(s: Unhasher) { return new Hasher(s, null); }
    generic(h: Writer) { return new Hasher(null, h); }
}
export class Hasher {
    constructor(readonly specialized: Unhasher | null, readonly generic: Writer | null) {
        if ((specialized === null) === (generic === null) || generic instanceof Unhasher ||
            specialized !== null && !(specialized instanceof Unhasher)) throw TypeError("incorrect hasher specialization");
    }
    ${write}(value: ${name}) {
        if (this.specialized) impl.${dispatch}_forUnhasher(this.specialized, value);
        else if (this.generic) impl.${dispatch}_forH(this.generic, value);
    }
}
export const impl = new Table();
export function ${get}(input: ${component}) {
    return typeof input === "bigint" ? impl.${component}_for_u64(input) :
        impl.${component}_for${word}({ ${source.field}: BigInt(input.${source.field}) });
}
`;
}

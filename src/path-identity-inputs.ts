// The original Rust hashes symbols by text and metadata by sorted UTF-8
// bytes. Keep the two framing rules separate. All hash state and output
// words pass through the existing hasher and rustc_hashes implementation.
const q=JSON.stringify;

export function hashInput(hash:string,fingerprint:string,compat:string){
  return `import {StableHasher as Backend,hashInteger} from "@rc2ts/hasher";
import {Hash64} from ${q(hash)};
import {impl,SipHasher128Hash} from ${q(hash+"/@api")};
export {Hash64};
export {Fingerprint} from ${q(fingerprint)};
export {Symbol,type u64} from ${q(compat)};
export type str=string;
export function str(s:string){return new Word(s)}

const conversion={
    from(words:[bigint,bigint]){
        return impl.FromStableHash_forHash64.from(new SipHasher128Hash(words))
    }
};
export class StableHasher{
    private readonly state=Backend.new();
    static new(){return new StableHasher()}
    hash(value:Hash64){this.state.write_u64(Hash64.as_u64(value))}
    hash_str(s:str){this.state.write(bytes(s));this.state.write_u8(255)}
    hash_u32(n:number){hashInteger(this.state,n,32,false,false)}
    hash_isize(n:number){hashInteger(this.state,n,64,true,true)}
    write(data:Uint8Array){this.state.write(data)}
    write_usize(n:number){this.state.write_usize(n)}
    finish(){return this.state.finish(conversion)}
}
export function bytes(s:str){
    if(!s.isWellFormed())throw TypeError("invalid str");
    return new Uint8Array(Buffer.from(s))
}
export class Word<T extends string=string>{
    readonly data:Uint8Array;
    constructor(readonly text:T){this.data=bytes(text)}
    hash(hasher:StableHasher){hasher.hash_str(this.text)}
    len(){return this.data.length}
    as_bytes(){return this.data}
    to_string_lossy(){return this}
    into_owned(){return this}
}
export type Vec<T extends string>=Word<T>[];
export function cmp(a:Word,b:Word){return Buffer.compare(a.data,b.data)}
export function dedup(items:Word[]){
    let prev:str|null=null;
    const result:Word[]=[];
    for(const s of items){
        if(prev!==s.text)result.push(s);
        prev=s.text;
    }
    return result;
}
export namespace std{
    export namespace env{
        export function var_os(key:string){
            const value=Reflect.get(Bun.env,key);
            return typeof value==="string"?new Word(value):null
        }
    }
}
`;
}

export function keyInput(host:string,paths:string,kinds:string[],compat:string){
  return `import {StableHasher} from ${q(host)};
export {StableHasher};
export {DefPathHash} from ${q(paths)};
export {Some,None,type Option,type Symbol} from ${q(compat)};
export type u32=number;
export type DefIndex=number;

class Integer{
    constructor(private readonly value:number){}
    hash(state:StableHasher){state.hash_u32(this.value)}
}
class Ordinal{
    constructor(private readonly tag:number){}
    hash(state:StableHasher){state.hash_isize(this.tag)}
}
class Text{
    constructor(private readonly text:string){}
    hash(state:StableHasher){state.hash_str(this.text)}
}
export function u32(n:number){return new Integer(n)}
export function str(s:string){return new Text(s)}
export function named<const N extends number>(tag:N){return (name:string)=>({tag,name})}
type Data={tag:number,name:string};
type Fields=Record<string,number|((name:string)=>Data)>;
export type Variant<T extends Fields>={
    [K in keyof T]:T[K] extends (name:string)=>infer R?R:T[K]
}[keyof T];
export namespace std{
    export namespace mem{
        export function discriminant(data:number|Data){
            return new Ordinal(typeof data==="number"?data:data.tag);
        }
    }
}
const kinds=${q(kinds)};
export function match(data:number|Data,payload:string[],some:(name:string)=>string|null,unit:string[],none:()=>null){
    if(typeof data==="number"){
        if(data>=0&&data<kinds.length&&unit.includes(kinds[data]))return none()
    }else{
        const i=data.tag;
        if(i>=0&&i<kinds.length&&payload.includes(kinds[i]))return some(data.name)
    }
    throw RangeError("unknown discriminant")
}
`;
}

export function identityInput(host:string,paths:string,keys:string,hash:string,edition:string,session:string,compat:string){
  return `import {Word} from ${q(host)};
export {StableCrateId,DefPathHash} from ${q(paths)};
export {DefKey,type DisambiguatedDefPathData,DefPathData} from ${q(keys)};
export {Hash64} from ${q(hash)};
export {Edition} from ${q(edition)};
export {Symbol,None} from ${q(compat)};
export {create_session_globals_then} from ${q(session)};
export function vec(...s:string[]){const words:Word[]=[];for(const word of s)words.push(new Word(word));return words}
export function assert_ne(a:{inner:bigint}|{as_u64():bigint},b:{inner:bigint}|{as_u64():bigint}){
    if(("inner" in a?a.inner:a.as_u64())===("inner" in b?b.inner:b.as_u64()))throw Error("assertion failed: left != right")
}
`;
}

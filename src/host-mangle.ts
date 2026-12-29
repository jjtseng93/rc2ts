// Local string sink and RFC 3492 encoder. No IDNA mapping or normalization:
// the mangler sees the original UTF-8 bytes, including combining sequences.
import {BufferString} from "./buffer-string";
export type u64=bigint;
export type usize=number;
export type str=string;
export type bool=boolean;
export type char=string;
export type Vec<T>=T[];
export type FxHashMap<K,V>=Map<K,V>;
export const FxHashMap={default<K,V>(){return new Map<K,V>();}};
export function bug(message:string,b:number|string,ident?:string):never{
    const name=typeof b==="string"?b:ident;
    const text=typeof b==="number"?message.replace("{}",""+b):message;
    throw Error(text.replace("{:?}",()=>JSON.stringify(name)));
}
class Bytes{
    constructor(readonly data:string){}
    into_bytes(){return new Octets(new Uint8Array(Buffer.from(this.data)));}
    len(){return Buffer.byteLength(this.data);}
}
export function str(s:string){return new Bytes(s);}
class Octets{
    constructor(readonly data:Uint8Array){}
    rfind(b:number){
        for(let i=this.data.length-1;i>=0;i--)if(this.data[i]===b)return i;
        return -1;
    }
    set(i:number,b:number){this.data[i]=b;}
}
export class String extends BufferString{
    static from(prefix:string){const s=new String();s.push_str(prefix);return s;}
    static from_utf8(bytes:Octets){
        return new Utf8(bytes.data);
    }
    write(format:"{}",n:number){this.push_str(n.toString());}
}
class Utf8{
    constructor(readonly bytes:Uint8Array){}
    unwrap(){return Buffer.prototype.toString.call(this.bytes,"utf8");}
}

const alphabet="abcdefghijklmnopqrstuvwxyz0123456789";
function adapt(delta:number,n:number,first:boolean){
    delta=Math.floor(delta/(first?700:2));
    delta+=Math.floor(delta/n);
    let offset=0;
    while(delta>455){offset+=36;delta=Math.floor(delta/35);}
    return offset+Math.floor(36*delta/(delta+38));
}
function encode(input:string):Bytes|undefined{
    const points:number[]=[];
    let out="";
    for(const ch of input){
        const cp=ch.codePointAt(0)!;
        if(cp>=0xd800&&cp<=0xdfff)return;
        if(cp<128)out+=ch;
        points.push(cp);
    }
    const ascii=out.length;
    let done=ascii,n=128,bias=72,delta=0;
    if(done>0)out+="-";
    while(done<points.length){
        let next=0x110000;
        for(const cp of points)if(cp>=n&&cp<next)next=cp;
        delta+=(next-n)*(done+1);
        if(delta>0xffffffff)return;
        n=next;
        for(const cp of points){
            if(cp<n&&++delta>0xffffffff)return;
            if(cp!==n)continue;
            let q=delta;
            for(let k=36;;k+=36){
                const t=Math.min(26,Math.max(1,k-bias));
                if(q<t)break;
                out+=alphabet[t+(q-t)%(36-t)];
                q=Math.floor((q-t)/(36-t));
            }
            out+=alphabet[q];
            bias=adapt(delta,done+1,done===ascii);
            delta=0;
            done++;
        }
        delta++;n++;
    }
    return new Bytes(out);
}
export const punycode={encode};

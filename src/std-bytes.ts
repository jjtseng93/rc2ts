import {$String} from "./std-lines";

// Each code unit in a decoded Rust byte literal is exactly one byte.
export function $b(text:string):Uint8Array{return Buffer.from(text,"latin1");}
// Ordinary growable Vecs use arrays. Adapt them once at an &[u8]
// boundary. File data and borrowed views already use Uint8Array.
export function $asBytes(data:readonly number[]|Uint8Array){
    return data instanceof Uint8Array?data:Uint8Array.from(data);
}
export function $byteSlice(data:Uint8Array,start:number,end=Number(data.length)){
    if(start<0||start>end||end>Number(data.length))throw RangeError("byte slice out of bounds");
    return Uint8Array.prototype.subarray.call(data,start,end);
}
function* $parts(data:Uint8Array,width:number){
    const n=Number(data.length);
    for(let i=0;i<n;i+=width)yield data.subarray(i,i+width);
}
export function $chunks(data:Uint8Array,width:number){
    if(!(width>0))throw RangeError("chunk size must be non-zero");
    return {
        [Symbol.iterator](){return $parts(data,width);},
        *enumerate(){
            let index=0;
            for(const part of $parts(data,width))yield [index++,part] as const;
        }
    };
}
export function* $bytes(input:Uint8Array){
    const n=Number(input.length);
    for(let i=0;i<n;i++)yield Number(input[i]);
}
export function* $entries(input:Uint8Array){
    const n=Number(input.length);
    for(let i=0;i<n;i++)yield [i,Number(input[i])] as const;
}
export const $rangeInclusive={contains(lo:number,hi:number,value:number){return lo<=value&&value<=hi;}};
export const $rangeExclusive={contains(lo:number,hi:number,value:number){return lo<=value&&value<hi;}};
const $lower="0123456789abcdef",$upper="0123456789ABCDEF";
export function $writeHex(output:$String,value:number,format:string,prefix="",suffix=""){
    if((format==="02x"||format==="02X")&&value<=255){
        const table=format==="02X"?$upper:$lower;
        output.text+=prefix+table.charAt(value>>>4)+table.charAt(value&15)+suffix;
    }else{
        const width=Number.parseInt(format,10)||0,uppercase=format.endsWith("X");
        const hex=value.toString(16).padStart(width,"0");
        output.text+=prefix+(uppercase?hex.toUpperCase():hex)+suffix;
    }
}
export const core={fmt:{Write:{write:$writeHex}}};

// A Map key includes every byte, including malformed UTF-8 and embedded
// zeros. A JS worker owns its own synchronous table. No references to the
// caller's mutable storage escape a lookup.
export namespace InternStorage {
  const decoder=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});
  export function key(value:Uint8Array){return Buffer.prototype.toString.call(value,"latin1");}
  export function as_bytes(value:string){return Buffer.from(value,"utf8");}
  export function from_utf8(value:Uint8Array){return TextDecoder.prototype.decode.call(decoder,value);}
  export function debug(values:Uint8Array[]){
    const texts:string[]=[];
    for(const bytes of values)texts.push("["+bytes.join(", ")+"]");
    return "["+texts.join(", ")+"]";
  }
}

// A mutable proc_macro2 token stream. Preserve byte positions for
// compile_error! fragments even after combining them with quoted text.
import {proc_macro as bridge} from "./host-token-stream";
export {quote} from "./host-syn";

export class Span {
  constructor(readonly start:number,readonly end:number){}
  static call_site(){return new Span(0,0);}
}
type Location={begin:number;end:number;span:Span};
export class TokenStream {
  private readonly locations:Location[]=[];
  #text:string;
  #span:Span;
  get span(){return this.#span;}
  get source(){return this.#text;}
  constructor(text="",span=Span.call_site()){this.#text=String(text);this.#span=span;}
  toString(){return this.#text;}
  clone(){
    const stream=new TokenStream(this.#text,this.#span);
    for(const loc of this.locations)stream.locations.push(loc);
    return stream;
  }
  extend(stream:string|TokenStream[]){
    if(typeof stream==="string")this.#text+=" "+stream;
    else for(const item of stream){
      if(!(item instanceof TokenStream))throw TypeError("expected tokens");
      this.extend_stream(item);
    }
  }
  extend_stream(stream:TokenStream){
    if(stream===this)throw TypeError("cannot extend a stream with itself");
    const offset=this.#text.length+1;
    this.#text+=" "+stream.#text;
    if(!stream.locations.length){
      if(stream.#text)this.locations.push({begin:offset,end:this.#text.length,span:stream.#span});
      return;
    }
    for(const loc of stream.locations)
      this.locations.push({begin:offset+loc.begin,end:offset+loc.end,span:loc.span});
  }
  location(begin:number,end:number){
    for(const entry of this.locations)if(entry.begin<=begin&&entry.end>=end)return entry.span;
  }
}
// Unit tests call a proc-macro's helper directly. Only invocations made
// through a compiler bridge have tracking available, including nested calls.
let depth=0;
export const proc_macro={
  tracked:bridge.tracked,
  is_available(){return depth!==0;},
  invoke<T>(f:(tokens:TokenStream)=>T,input:TokenStream){
    depth++;
    try{return f(input);}
    finally{depth--;}
  },
};
export function byteOffsets(text:string){
  const offsets=new Uint32Array(text.length+1);
  let bytes=0;
  for(let i=0;i<text.length;i++){
    offsets[i]=bytes;
    const c=text.codePointAt(i)!;
    bytes+=c<128?1:c<2048?2:c<65536?3:4;
    if(c>65535){offsets[++i]=bytes;}
  }
  offsets[text.length]=bytes;
  return offsets;
}

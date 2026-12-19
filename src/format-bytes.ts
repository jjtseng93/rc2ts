import type {FormatTrait} from "../output/rustc_ast/src/format.partial";
import type {Span} from "./parse-compat";
import type {Result} from "./compat";

// core::fmt indexes argument/trait pairs. Store the mapping alongside the
// template until the backend can use libcore's Argument constructors.
export const usize={MAX:Number.MAX_SAFE_INTEGER};
export function unwrap_or(index:Result<number,number>,fallback:number){
  return "value" in index?index.value:fallback;
}
export type ArgumentType=FormatTrait|-1;
export class ArgumentRef {
  constructor(readonly index:number,readonly ty:ArgumentType,readonly span:Span|null){}
}
export class FxIndexMap {
  private readonly positions=new Map<number,number>();
  readonly entries:ArgumentRef[]=[];
  static default(){return new FxIndexMap();}
  get length(){return this.entries.length;}
  insert_full(index:number,ty:ArgumentType,span:Span|null){
    if(index===usize.MAX)throw SyntaxError("invalid format argument index");
    const key=index*256+ty;
    const existing=this.positions.get(key);
    if(existing!==undefined)return existing;
    const position=this.entries.length;
    this.entries.push(new ArgumentRef(index,ty,span));
    this.positions.set(key,position);
    return position;
  }
}
export class ByteSymbol {
  private constructor(readonly bytes:Uint8Array,readonly arguments_:readonly ArgumentRef[]){}
  // Keep the backend view separate from the union of MIR constant payloads.
  view(){return new ByteSymbol(this.bytes,this.arguments_);}
  static intern(bytecode:Vec,argmap:FxIndexMap){
    return new ByteSymbol(Uint8Array.from(bytecode.values),argmap.entries);
  }
}

// Use the same native UTF-8 fast path as the translated str byte search.
export function as_bytes(s:string){
  return TextEncoder.prototype.encode.call(new TextEncoder(),s);
}
export function floor_char_boundary(buf:Uint8Array,limit:number){
  if(limit>=buf.length)return buf.length;
  while(limit>0 && (buf[limit]&0xc0)===0x80)limit--;
  return limit;
}
// Byte vector for core::fmt, including its little-endian integer fields.
export class Vec {
  readonly values:number[]=[];
  static new(){return new Vec();}
  get length(){return this.values.length;}
  push(value:number){this.values.push(value);}
  set(i:number,opcode:number){Reflect.set(this.values,i,opcode);}
  extend_from_slice(value:number,width:number){
    if(typeof value!=="number")throw TypeError("expected an integer");
    for(let i=0;i<width;i++)this.values.push((value>>>(8*i))&255);
  }
  extend(buf:Uint8Array,len:number){
    for(let i=0;i<len;i++)this.values.push(buf[i]);
  }
}

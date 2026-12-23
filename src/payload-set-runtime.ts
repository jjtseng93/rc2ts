// Native storage for an impl-style set of distinct single-bit flags.
// The translator verifies the declaration order and the package's raw
// bit operations, including subtraction and the final unknown remainder.
import {Err,Ok,None,Some,type Result,type Option,type str,type fmt} from "./compat";

export type FlagPairs<T>=readonly (readonly [T,T])[];
type Maker<T>=new(bits:number)=>T;
class Flags<T extends Flags<T>> {
  constructor(readonly mask:number,private readonly names:readonly string[],private readonly make:Maker<T>,width:8|16|32){
    if(!Number.isInteger(mask)||mask<0||mask>=2**width)throw RangeError("flag bits out of range");
  }
  // Store each named singleton once so every re-export returns the same
  // immutable value. The verified constants are all distinct powers of two.
  static singles<T>(make:Maker<T>){
    const flags=new Map<number,T>();
    return (bits:number)=>{
      let value=flags.get(bits);
      if(!value){value=new make(bits);flags.set(bits,value);}
      return value;
    };
  }
  static empty<T>(this:Maker<T>){return new this(0);}
  static default<T>(this:Maker<T>){return new this(0);}
  static all<T extends Flags<T>>(this:Maker<T>){
    const empty=new this(0);
    return new this(2**empty.names.length-1);
  }
  bits(){return this.mask;}
  contains(other:T){return ((this.mask&other.mask)>>>0)===other.mask;}
  union(other:T){return new this.make((this.mask|other.mask)>>>0);}
  difference(other:T){return new this.make((this.mask&~other.mask)>>>0);}
  iter(){
    const values:T[]=[];
    let remaining=this.mask;
    for(let i=0;i<this.names.length&&remaining;i++){
      const flag=1<<i;
      if(remaining&flag){
        values.push(new this.make(flag));
        remaining=(remaining&~flag)>>>0;
      }
    }
    if(remaining)values.push(new this.make(remaining));
    return values;
  }
  // bitflags::parser::to_writer preserves the first formatter error.
  debug_fmt(writer:fmt.Formatter):fmt.Result{
    let first=true,remaining=this.mask;
    for(let i=0;i<this.names.length&&remaining;i++){
      if(!(remaining&(1<<i)))continue;
      if(!first){
        const separator=writer.write_str(" | ");
        if(!separator.ok)return separator;
      }
      first=false;
      const part=writer.write_str(this.names[i]);
      if(!part.ok)return part;
      remaining=(remaining&~(1<<i))>>>0;
    }
    if(remaining){
      if(!first){
        const separator=writer.write_str(" | ");
        if(!separator.ok)return separator;
      }
      const prefix=writer.write_str("0x");
      if(!prefix.ok)return prefix;
      return writer.write_str(remaining.toString(16));
    }
    return Ok(undefined);
  }
  debug(){
    const text=new DebugText();
    this.debug_fmt(text);
    return text.value;
  }
}
class DebugText {
  value="";
  write_str(s:string){this.value+=s;return Ok(undefined);}
}
export class FlagSet8<T extends Flags<T>> extends Flags<T> {
  constructor(mask:number,names:readonly string[],make:Maker<T>){super(mask,names,make,8);}
}
export class FlagSet16<T extends Flags<T>> extends Flags<T> {
  constructor(mask:number,names:readonly string[],make:Maker<T>){super(mask,names,make,16);}
}
export class FlagSet32<T extends Flags<T>> extends Flags<T> {
  constructor(mask:number,names:readonly string[],make:Maker<T>){super(mask,names,make,32);}
}

export function matchFlags<T extends Flags<T>>(value:T,arms:readonly (readonly [T,string])[]):Option<str<"static">>{
  for(const [flag,text] of arms)if(flag.mask===value.mask)return Some(text);
  return None;
}
export function parseFlags<T>(text:string,arms:readonly (readonly [string,T])[],error:string):Result<T,string>{
  for(const [key,value] of arms)if(key===text)return Ok(value);
  return Err(error);
}

// Schemars accepts a JSON object or a boolean as a schema. The object
// shape used here is produced by a checked serde_json::json! expansion.
export namespace schemars {
  declare const generator:unique symbol;
  export type SchemaGenerator={readonly [generator]:true};
  export type Schema={type:string;enum:(string|null)[]};
  export function json_schema(value:Schema):Schema{
    if(!value||typeof value!=="object"||Array.isArray(value))throw TypeError("expected a schema object");
    return {type:value.type,enum:value.enum};
  }
}

export namespace serde {
  const decoder=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});
  export interface Deserializer<L> {
    readonly Error:unknown;
    deserialize_string(visitor:StringVisitor<this["Error"]>):Result<string,this["Error"]>;
    custom(message:string):this["Error"];
    invalid_value(bytes:Uint8Array,expected:string):this["Error"];
  }
  type Invalid<E>={invalid_value(bytes:Uint8Array,expected:string):E};
  export class StringVisitor<E>{
    constructor(private source:Invalid<E>){}
    expecting(){return "a string";}
    visit_str(value:string):Result<string,E>{
      if(!value.isWellFormed())throw TypeError("invalid UTF-16 string");
      return Ok(value);
    }
    visit_string(value:string):Result<string,E>{return this.visit_str(value);}
    visit_bytes(value:Uint8Array):Result<string,E>{
      try{return Ok(TextDecoder.prototype.decode.call(decoder,value));}
      catch(e){
        if(!(e instanceof TypeError))throw e;
        return Err(this.source.invalid_value(value,this.expecting()));
      }
    }
    visit_byte_buf(value:Uint8Array):Result<string,E>{return this.visit_bytes(value);}
  }
  export const String={
    deserialize<D extends Deserializer<unknown>>(source:D):Result<string,D["Error"]>{
      return source.deserialize_string(new StringVisitor<D["Error"]>(source));
    },
  };
  export function map_err<T,D extends Deserializer<unknown>>(result:Result<T,string>,source:D):Result<T,D["Error"]>{
    if(result.ok)return result;
    return Err(source.custom(result.error));
  }
}

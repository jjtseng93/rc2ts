// Rust decimal parsing consumes the complete string. Leading '+' is
// accepted, but whitespace, non-ASCII digits and numeric prefixes are not.
import type {fmt,Result} from "./compat";
export type FromStr<T,E>=(text:string)=>Result<T,E>;
export function split_once(text:string,pattern:string):[string,string|undefined]{
  const i=text.indexOf(pattern);
  return i<0?[text,undefined]:[text.slice(0,i),text.slice(i+pattern.length)];
}

export type IntErrorKind="Empty"|"InvalidDigit"|"PosOverflow";
export class ParseIntError{
  constructor(private readonly reason:IntErrorKind){}
  kind(){return this.reason;}
}

export function unsignedDecimal(text:string,bits:8|16|32):number|IntErrorKind{
  if(!text.length)return "Empty";
  let i=Number(text[0]==="+"),value=0;
  if(i===text.length)return "InvalidDigit";
  const max=2**bits-1;
  for(;i<text.length;i++){
    const digit=text.charCodeAt(i)-48;
    if(digit<0||digit>9)return "InvalidDigit";
    value=value*10+digit;
    if(value>max)return "PosOverflow";
  }
  return value;
}

type Parse=(text:string,bits:8|16|32)=>number;
export function FromStr<T>(body:(parse:Parse)=>T):Result<T,ParseIntError>{
  let error:ParseIntError|undefined;
  const fail=(kind:IntErrorKind):never=>{error=new ParseIntError(kind);throw kind;};
  const parse:Parse=(text,bits)=>{
    const n=unsignedDecimal(text,bits);
    return typeof n==="number"?n:fail(n);
  };
  try{return {ok:true,value:body(parse)};}
  catch(e){if(error)return {ok:false,error};throw e;}
}
export class Display{
  private readonly pieces:(string|number)[]=[];
  write(...items:(string|number)[]){
    for(const v of items)this.pieces.push(v);
  }
  fmt(out:fmt.Formatter):fmt.Result{
    for(const v of this.pieces){
      const result=out.write_str(String(v));
      if(!result.ok)return result;
    }
    return {ok:true,value:undefined};
  }
  toString(){return this.pieces.join("");}
}
export function from_fn(body:(out:Display)=>void){
  const value=new Display();body(value);return value;
}
// Match str::fmt(Debug) and char::escape_debug_ext, including the two
// printable halfwidth marks that are also Unicode grapheme extenders.
export function quoted(text:string){
  let result='"';
  for(const c of text){
    if(c==='"'||c==="\\")result+="\\"+c;
    else if(c==="\n")result+="\\n";
    else if(c==="\r")result+="\\r";
    else if(c==="\t")result+="\\t";
    else if(c==="\0")result+="\\0";
    else if(c!==" "&&c!=="\uff9e"&&c!=="\uff9f"&&
      /[\p{C}\p{White_Space}\p{Grapheme_Extend}\p{Default_Ignorable_Code_Point}]/u.test(c)){
      result+="\\u{"+c.codePointAt(0)!.toString(16)+"}";
    }else result+=c;
  }
  return result+'"';
}
export function debug(variants:Record<string,unknown>,value:number|{tag:number;v0?:string},count?:number){
  // Numeric enum keys include TS reverse mappings. Tagged enums may
  // reserve the first payload slot even on a unit variant.
  const names=Object.keys(variants);
  if(typeof value==="number"){
    // Unit projections assign consecutive discriminants starting at 0.
    // A namespace can append static methods after the declared variants.
    // Only the original members contribute reverse-mapping entries.
    return names.at(names.at(0)==="0" ? value+(count??names.length/2) : value)!;
  }
  const name=names.at(value.tag)!;
  return value.v0===undefined ? name : name+"("+quoted(value.v0)+")";
}

export function debug_option(variants:Record<string,unknown>,value:number|null,count:number){
  return value===null?"None":"Some("+debug(variants,value,count)+")";
}

export function is_ascii_alphabetic(ch:string){
  const x=ch.charCodeAt(0)|32;
  return x>=97&&x<=122;
}

// The parser reports the first bad digit or overflow while consuming the
// original UTF-8 string. An unsigned 64-bit word never goes through Number.
export function parse_usize(text:string):Result<bigint,ParseIntError>{
  if(!text.length)return {ok:false,error:new ParseIntError("Empty")};
  let i=Number(text[0]==="+"),value=0n;
  if(i===text.length)return {ok:false,error:new ParseIntError("InvalidDigit")};
  for(;i<text.length;i++){
    const digit=text.charCodeAt(i)-48;
    if(digit<0||digit>9)return {ok:false,error:new ParseIntError("InvalidDigit")};
    value=value*10n+BigInt(digit);
    if(value>0xffff_ffff_ffff_ffffn)return {ok:false,error:new ParseIntError("PosOverflow")};
  }
  return {ok:true,value};
}

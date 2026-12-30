import {Groups,split} from "./source-groups";
import {identifierToken} from "./rust-tokens";
import {decodeRustString,decodeRustBytes} from "./unescape";

// An unsuffixed integer remains an integer even when the other operand
// is f64. Ignore Rust digit separators and avoid JS legacy octal literals.
export function decimalFloat(token:string){
  if(!/^\d/.test(token)||!/[.eE]|f64$/.test(token))return;
  if(!/^\d[\d_]*(?:\.[\d_]*)?(?:[eE][+-]?_*\d[\d_]*)?(?:f64)?$/.test(token))return;
  const text=token.replace(/f64$/,"").replaceAll("_","").replace(/^0+(?=\d)/,"");
  if(!Number.isFinite(Number(text)))throw SyntaxError("out of range f64 literal");
  return text;
}

// Parse once while translating. A byte loop should never reparse its
// format string or call printf per digit.
export class HexWrite {
  constructor(readonly dest:string,readonly arg:string[],readonly prefix:string,
    readonly width:number,readonly upper:boolean,readonly suffix:string){}
}
export function hexWrite(g:Groups,group:string){
  const args=split(g.body(group));
  const target=args[0],format=args[1];
  if(!target||target.length!==1||!identifierToken(target[0])||!format||format.length!==1||!format[0].startsWith('"'))
    throw SyntaxError("expected write!(string, literal, ...)");
  const text=decodeRustString(format[0].slice(1,-1));
  const m=/^([^{}]*)\{([^{}:]*):(?:0(\d+))?([xX])\}([^{}]*)$/u.exec(text);
  if(!m||m[2]&&!identifierToken(m[2])||args.length!==(m[2]?2:3))
    throw SyntaxError("expected one hexadecimal write! field");
  const width=Number(m[3]??0);
  if(width>64)throw SyntaxError("unsupported hexadecimal width");
  return new HexWrite(target[0],m[2]?[m[2]]:args[2],m[1],width,m[4]==="X",m[5]);
}
export function byteString(token:string){
  if(token.startsWith('b"')&&token.endsWith('"'))return decodeRustBytes(token.slice(2,-1));
  const raw=/^br(#{0,255})"([\s\S]*)"\1$/.exec(token);
  if(!raw)return;
  if(/[^\x00-\x7f]/.test(raw[2]))throw SyntaxError("non-ASCII raw byte string");
  return raw[2];
}

export class CharRange{
  constructor(readonly low:string,readonly high:string,readonly inclusive:boolean){}
}
// Rust orders chars by Unicode scalar value. JS string ordering would
// compare UTF-16 code units and put astral characters before U+E000.
function character(token:string){
  if(!token?.startsWith("'")||!token.endsWith("'"))throw SyntaxError("expected character literal");
  const c=decodeRustString(token.slice(1,-1));
  if(c.length!==(c.codePointAt(0)!>0xffff?2:1))throw SyntaxError("expected one scalar");
  return c;
}
export function charRanges(pattern:string[]){
  if(!Array.isArray(pattern))throw TypeError("expected character pattern");
  const ranges:CharRange[]=[];
  for(let i=0;i<pattern.length;){
    const low=character(pattern[i++]);
    let high=low,inclusive=true;
    if(pattern[i]===".."){
      i++;
      inclusive=pattern.at(i)==="=";
      if(inclusive)i++;
      high=character(pattern[i++]);
      if(high.codePointAt(0)!<low.codePointAt(0)!+(inclusive?0:1))throw SyntaxError("E0030 empty character range");
    }
    ranges.push(new CharRange(low,high,inclusive));
    if(i===pattern.length)break;
    if(pattern[i++]!=="|"||i===pattern.length)throw SyntaxError("invalid character pattern");
  }
  return ranges;
}

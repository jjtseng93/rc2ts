import {Groups,split} from "./source-groups";
import {identifierToken} from "./rust-tokens";
import {decodeRustString,decodeRustBytes} from "./unescape";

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

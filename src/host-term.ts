import {type u8, type usize, Ok} from "./compat";
import {AnsiColor as Color, Style} from "./host-style";
export {Effects,Style} from "./host-style";
export * from "./host-term-bytes";
export {type u8,type usize,Ok,Err,Some,None,Option} from "./compat";

import {stdout as standardOutput,cleanup as shutdown} from "./host-term-stdout";
export {anstream,eprintln,bytes} from "./host-term-stdout";
export {PathBuf,fs,env,lines,assert,assert_eq,utf8,unwrap,equal_bytes,manifestDir} from "./host-term-tests";
export namespace io {
  export type Result<T=void>=import("./compat").Result<T,Error>;
  export const stdout=standardOutput;
  export const cleanup=shutdown;
}
// The terminal writer stores its counters in thread_local! cells. A Rust
// test gets fresh initial values even if an earlier test failed or returned
// without resetting its cursor. Restore the caller on unwinding.
let cells=new WeakMap<Cell,usize>();
export function test_thread(){
  const outer=cells;
  cells=new WeakMap<Cell,usize>();
  return ()=>{cells=outer;};
}
export class Cell {
  constructor(private initial:usize){}
  get(){return cells.get(this)??this.initial;}
  set(value:usize){
    if(value<0||!Number.isSafeInteger(value))throw RangeError("invalid usize");
    cells.set(this,value);
  }
}
class Foreground {
  constructor(private readonly value:Color){}
  on_default(){return Style.new().fg_color(this.value);}
}
export const AnsiColor={
  Black:new Foreground(Color.Black),
  Red:new Foreground(Color.Red),
  Green:new Foreground(Color.Green),
  Yellow:new Foreground(Color.Yellow),
  Blue:new Foreground(Color.Blue),
  Magenta:new Foreground(Color.Magenta),
  Cyan:new Foreground(Color.Cyan),
  White:new Foreground(Color.White),
  BrightBlack:new Foreground(Color.BrightBlack),
  BrightRed:new Foreground(Color.BrightRed),
  BrightGreen:new Foreground(Color.BrightGreen),
  BrightYellow:new Foreground(Color.BrightYellow),
  BrightBlue:new Foreground(Color.BrightBlue),
  BrightMagenta:new Foreground(Color.BrightMagenta),
  BrightCyan:new Foreground(Color.BrightCyan),
  BrightWhite:new Foreground(Color.BrightWhite),
};
function encode(text:string):Buffer{return Buffer.from(text);}
export class Vec<T extends u8> {
  readonly data:T[]=[];
  write_all(text:string):io.Result{
    const bytes=encode(text);
    for(let i=0;i<bytes.length;i++)this.data.push(bytes[i] as T);
    return Ok(undefined);
  }
}
export function write(buf:Vec<u8>,style:Style,text:str){buf.write_all(style.render()+text+style.render_reset());}
export function writeln(buf:Vec<u8>,text:string){return buf.write_all(text+"\n");}

export type str=string;
export function trim_start(text:str){return text.replace(/^\p{White_Space}+/u,"");}
export function is_whitespace(ch:str){return /^\p{White_Space}$/u.test(ch);}

// Carry UTF-16 boundaries internally while counting Unicode scalars. All
// exposed indices are used with JS slice, never emitted as byte positions.
class Indices {
  private offset=0;
  constructor(private readonly text:str){}
  next():[number,str]|null{
    const i=this.offset,c=this.text.codePointAt(i);
    if(c===undefined)return null;
    this.offset+=c>0xffff?2:1;
    return [i,String.fromCodePoint(c)];
  }
  nth(n:usize){
    if(n<0)throw RangeError("column overflow");
    while(n-->0)if(!this.next())return null;
    return this.next();
  }
  rev(){return new Reverse(this.text);}
  find(test:(ch:string)=>boolean){
    for(let p=this.next();p;p=this.next())if(test(p[1]))return p;
    return null;
  }
  count(){let n=0;while(this.next())n++;return n;}
}
class Reverse {
  constructor(private readonly text:str){}
  find(test:(ch:string)=>boolean):[number,str]|null{
    for(let i=this.text.length;i>0;){
      const end=i,c=this.text.charCodeAt(--i);
      if(c>=0xdc00&&c<=0xdfff)i--;
      const ch=this.text.slice(i,end);
      if(test(ch))return [i,ch];
    }
    return null;
  }
}
class Tail {
  constructor(private readonly value:str|null){}
  map_or(fallback:str,f:(s:str)=>str){return this.value===null?fallback:f(this.value);}
}
class View {
  constructor(private readonly text:str){}
  char_indices(){return new Indices(this.text);}
  chars(){return this.char_indices();}
  slice(start:number,end:number){
    if(end>this.text.length)throw RangeError("invalid byte offset");
    return this.text.slice(start,end);
  }
  get(index:number){
    // The source asks for one byte past a whitespace character. A single
    // byte into non-ASCII whitespace is not a valid UTF-8 boundary.
    if(index>this.text.length||this.text.charCodeAt(index-1)>127)return new Tail(null);
    return new Tail(this.text.slice(index));
  }
}
export function str(s:string){return new View(s);}
export {TreeVec,iter} from "./host-term-vector";

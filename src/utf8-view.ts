// A Rust &str identifies a byte range inside a particular allocation. Equal
// text need not have the same pointer. Views share storage and never rescan a
// prefix to find the next scalar or to split a long input repeatedly.
import {quoted} from "./host-numbers";
import type {fmt} from "./compat";

class Storage {
  private readonly ids=new Map<number,object>();
  constructor(readonly bytes:Buffer){}
  pointer(offset:number){
    let address=this.ids.get(offset);
    if(!address){address={};this.ids.set(offset,address);}
    return address;
  }
}

export class ScalarChar {
  constructor(readonly value:string,private readonly width:number){}
  as_u8(){return this.value.codePointAt(0)!&255;}
  len_utf8(){return this.width;}
  static is_ascii_digit(c:ScalarChar){return c.is_ascii_digit();}
  is_ascii_digit(){return this.value>="0"&&this.value<="9";}
  is_ascii_alphabetic(){
    return this.value>="a"&&this.value<="z"||this.value>="A"&&this.value<="Z";
  }
  is_ascii_alphanumeric(){return this.is_ascii_alphabetic()||this.is_ascii_digit();}
}

class Scalars {
  constructor(private readonly bytes:Buffer,private at:number,private readonly end:number){}
  next():ScalarChar|null{
    if(this.at===this.end)return null;
    const from=this.at,b=this.bytes[from];
    const width=b<128?1:b<224?2:b<240?3:4;
    this.at+=width;
    return new ScalarChar(this.bytes.toString("utf8",from,this.at),width);
  }
}

export class Utf8View {
  private constructor(private readonly storage:Storage,private readonly start:number,private readonly end:number){}
  static from(input:string){
    if(!input.isWellFormed())throw RangeError("unpaired surrogate in Rust str");
    const bytes=Buffer.from(input);
    return new Utf8View(new Storage(bytes),0,Buffer.byteLength(input));
  }
  len(){return this.end-this.start;}
  as_bytes(){return this;}
  as_ptr(){return this.storage.pointer(this.start);}
  chars(){return new Scalars(this.storage.bytes,this.start,this.end);}
  to_string(){return this.storage.bytes.toString("utf8",this.start,this.end);}
  private boundary(i:number){
    return Number.isSafeInteger(i)&&i>=0&&i<=this.len()&&
      (i===this.len()||(this.storage.bytes[this.start+i]&192)!==128);
  }
  slice(begin:number,end=this.len()){
    if(begin>end||!this.boundary(begin)||!this.boundary(end))throw RangeError("invalid UTF-8 byte range");
    return new Utf8View(this.storage,this.start+begin,this.start+end);
  }
  find(needle:string):number|null{
    const i=this.storage.bytes.indexOf(needle,this.start);
    return i<0||i+Buffer.byteLength(needle)>this.end?null:i-this.start;
  }
}

export function writeSlices(out:fmt.Formatter,pattern:string,before:Utf8View,after:Utf8View):fmt.Result {
  const parts=pattern.split("{:?}");
  if(parts.length!==3)throw SyntaxError("expected two Debug arguments");
  return out.write_str(parts[0]+quoted(before.to_string())+parts[1]+quoted(after.to_string())+parts[2]);
}

export function matchBool<T>(value:boolean,arms:{true:T;false:T}):T{
  return value?arms.true:arms.false;
}

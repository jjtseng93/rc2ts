import {Chars} from "./compat";
import {text} from "./host-text";
class Maybe<T>{
  constructor(readonly value:T|null){}
  is_some_and(f:(t:T)=>boolean){return this.value!==null&&f(this.value);}
  map(f:(t:T)=>number){return new OptionalIndex(this.value!==null?f(this.value):null);}
}
class OptionalIndex{
  constructor(readonly value:number|null){}
  unwrap_or(fallback:number){return this.value??fallback;}
}
export class Line{
  constructor(public text:string){}
  set(value:string){this.text=value;}
  is_empty(){return this.text==="";}
  len(){return Buffer.byteLength(this.text);}
  chars(){return this;}
  all(s:string){
    for(const c of this.text)if(c!==s)return false;
    return true;
  }
  trim(){return new Line(text.trim(this.text));}
  trim_start(){
    const s=this.text;
    if(!s.includes("\u0085")&&!s.includes("\uFEFF"))return new Line(s.trimStart());
    let i=0;
    while(i<s.length&&/\p{White_Space}/u.test(s[i]))i++;
    return new Line(s.slice(i));
  }
  contains(c:string){return this.text.includes(c);}
  starts_with(c:string){return this.text.startsWith(c);}
  strip_prefix(c:string){return this.starts_with(c)?this.text.slice(c.length):null;}
  slice(i:number,end=this.len()){
    if(i>end)throw RangeError("inverted string range");
    const it=new Chars(this.text);
    it.advance_bytes(i);
    const start=it.utf16_offset();
    it.advance_bytes(end-i);
    return new Line(this.text.slice(start,it.utf16_offset()));
  }
  to_string(){return this.text;}
  // Rust consumes CR only when part of CRLF. A final newline
  // terminates the previous line without appending another empty row.
  lines(){
    const s=String(this.text),items:Line[]=[];
    let from=0;
    for(;;){
      const end=Number(s.indexOf("\n",from));
      if(end<0)break;
      const line=s.slice(from,end);
      items.push(new Line(line.endsWith("\r")?line.slice(0,-1):line));
      from=end+1;
    }
    if(from<s.length)items.push(new Line(s.slice(from)));
    return new Lines(items);
  }
}
export class Lines{
  constructor(readonly items:Line[]){}
  collect(){return this;}
  iter_mut(){return this.items;}
  first(){return new Maybe(this.len()?this.at(0):null);}
  at(i:number){
    if(i<0||i>=this.len())throw RangeError("invalid line index");
    return this.items.at(i)!;
  }
  len(){return this.items.length;}
  slice(i:number,end:number){
    if(i<0||i>end||end>this.len())throw RangeError("invalid line range");
    const result:Line[]=[];
    for(;i<end;i++)result.push(this.at(i));
    return new Lines(result);
  }
  join(delimiter:string){
    let out="",first=true;
    for(const line of this.items){
      if(!first)out+=delimiter;
      out+=line.text;first=false;
    }
    return out;
  }
}

import {canonicalize} from "./host-paths";
// File adapters are admitted only for a finite input and pure closures.
// Array.from runs a projection left to right. Only any short-circuits.
import {text as str} from "./host-text";
const decoder=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});
export function eprintln(pattern:string,arg:string){
  console.error(pattern.replace("{}",()=>arg));
}
export function pair<T,U>(a:T,b:U):[T,U]{return [a,b];}
class Rows<T>{
  constructor(private readonly data:T[]){}
  map<U>(fn:(x:T)=>U){return new Rows(Array.from(this.data,fn));}
  filter(fn:(x:T)=>boolean){
    const out:T[]=[];
    for(const x of this.data)if(fn(x))out.push(x);
    return new Rows(out);
  }
  any(fn:(x:T)=>boolean){
    for(const x of this.data)if(fn(x))return true;
    return false;
  }
  collect(){return new RowVec(this.data);}
}
export class RowVec<T>{
  constructor(private readonly data:T[]){}
  iter(){return new Rows(this.data);}
  into_iter(){return new Rows(this.data);}
  is_empty(){return !this.data.length;}
}
class Line{
  constructor(private readonly text:string){}
  trim(){return new Line(str.trim(this.text));}
  is_empty(){return this.text==="";}
  to_owned(){return this.text;}
  split_once(pattern:string){
    const pair=str.split_once(this.text,pattern);
    return pair!==null?[new Line(pair[0]),new Line(pair[1])] as [Line,Line]:null;
  }
}
class Text{
  constructor(private readonly data:string){}
  lines(){
    const rows=this.data.split("\n");
    const end=rows.length-1;
    // A lone CR, in particular at the end of the file, remains data.
    if(!this.data||this.data.endsWith("\n"))rows.pop();
    return new Rows(Array.from(rows,(s,i)=>new Line(i!==end&&s.endsWith("\r")?s.slice(0,-1):s)));
  }
}
class Read{
  constructor(readonly data:Text|null,readonly err?:unknown){}
  unwrap(){
    if(!this.data)throw Error("read_to_string: called unwrap() on Err",{cause:this.err});
    return this.data;
  }
}
export const fs={
  canonicalize,
  read_to_string(path:string){
    let bytes:Uint8Array;
    try{bytes=Bun.mmap(path,{shared:false});}
    catch(e){
      // A whole-file map without offsets on an empty regular file has
      // zero length. Match the mmap failure only, never an open error.
      if(!/^Error: EINVAL: [^,]+, mmap$/.test(String(e)))return new Read(null,e);
      bytes=new Uint8Array();
    }
    try{return new Read(new Text(TextDecoder.prototype.decode.call(decoder,bytes)));}
    catch(e){return new Read(null,e);}
  },
};

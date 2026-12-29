// Rust str slices are indexed by bytes. Validate at the file boundary, then
// borrow the same backing store and reject cuts inside a code point.
const decoder=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});
import {openSync,readFileSync,writeSync,closeSync} from "node:fs";

function checked(data:Uint8Array){
  TextDecoder.prototype.decode.call(decoder,data);
  return data;
}
function boundary(data:Uint8Array,i:number){
  if(!Number.isSafeInteger(i)||i<0||i>data.length||(i!==data.length&&(data[i]&192)===128))
    return panic("invalid UTF-8 byte offset");
}
class Slice{
  readonly #data:Uint8Array;
  constructor(data:Uint8Array){this.#data=data;}
  as_bytes(){return this.#data;}
  contains(pattern:string){return Buffer.prototype.includes.call(this.#data,pattern);}
  find(pattern:string){return Buffer.prototype.indexOf.call(this.#data,pattern);}
  rfind(pattern:string){return Buffer.prototype.lastIndexOf.call(this.#data,pattern);}
  slice(start:number,end=this.#data.length){
    boundary(this.#data,start);boundary(this.#data,end);
    if(start>end)return panic("reversed str range");
    return new Slice(Uint8Array.prototype.subarray.call(this.#data,start,end));
  }
  lines(){return new Lines(this.#data);}
}
class Lines{
  #i=0;
  readonly #length:number;
  readonly #data:Uint8Array;
  constructor(data:Uint8Array){this.#data=data;this.#length=Number(data.length);}
  next():Slice|null{
    const i=this.#i;
    if(i>=this.#length)return null;
    const lf=Number(Buffer.prototype.indexOf.call(this.#data,10,i));
    this.#i=lf<0?this.#length:lf+1;
    const end=lf<0?this.#length:lf-Number(lf>i&&Reflect.get(this.#data,lf-1)===13);
    return new Slice(Uint8Array.prototype.subarray.call(this.#data,i,end));
  }
}
const write:(fd:number,bytes:Uint8Array,at:number,size:number)=>number=writeSync;
const read:(path:string)=>Buffer=readFileSync;
// Operands have already been rendered by Display / Debug at the caller.
export function format_io(pattern:string,...args:(string|number|bigint)[]){
  return render_io(pattern,args);
}
function render_io(pattern:string,args:readonly(string|number|bigint)[]){
  let i=0;
  return pattern.replace(/\{(?:[a-zA-Z_]\w*)?(?::\?)?\}/g,()=>String(args[i++]));
}
class File {
  constructor(private readonly fd:number){}
  async write_all(bytes:Uint8Array){
    for(let i=0;i<bytes.length;){
      const n=Number(await Promise.try(write,this.fd,bytes,i,bytes.length-i));
      if(!Number.isSafeInteger(n)||n<=0||n>bytes.length-i)throw Error("failed to write whole buffer");
      i+=n;
    }
  }
  async writeln(pattern:string,...args:string[]){
    await this.write_all(Buffer.from(render_io(pattern,args)+"\n"));
  }
  async close(){try{await Promise.try(closeSync,this.fd);}catch{/* Rust Drop ignores close errors. */}}
}
class OpenOptions{
  private createFile=false;
  private writable=false;
  private trunc=false;
  private appendFile=false;
  static new(){return new OpenOptions();}
  create(on:boolean){this.createFile=on;return this;}
  append(on:boolean){this.appendFile=on;return this;}
  write(on:boolean){this.writable=on;return this;}
  truncate(on:boolean){this.trunc=on;return this;}
  async open(path:string){
    if(!this.writable&&!this.appendFile)throw Error("no access mode set");
    if(!this.createFile||this.trunc===this.appendFile)throw Error("invalid mode");
    const fd=Number(await Promise.try(openSync,path,this.appendFile?"a":"w"));
    if(!Number.isSafeInteger(fd)||fd<0)throw Error("invalid file descriptor");
    return fd;
  }
}
function panic(message:string):never{console.error("thread 'main' panicked:",message);process.exit(101);}
function unwrapIndex(i:number){
  if(i<0)return panic("called Option::unwrap() on a None value");
  return i;
}
function report(error:unknown):never{
  console.error("Error: "+String(error));
  process.exit(1);
}
export const Script={
  unwrap<T>(result:import("./compat").Result<T,string>){
    if(result.ok)return result.value;
    throw Error("called Result::unwrap() on an Err value: "+result.error);
  },
  env:{var(key:string){
    const value=Reflect.get(Bun.env,key);
    if(typeof value!=="string")return panic("called Result::unwrap() on Err: NotPresent");
    return value;
  }},
  str:{from_utf8(bytes:Uint8Array){return TextDecoder.prototype.decode.call(decoder,bytes);}},
  fs:{
    read(file:string){
      try{return Bun.mmap(file,{shared:false});}
      catch(e){if(/^Error: EINVAL: [^,]+, mmap$/.test(String(e)))return new Uint8Array();throw e;}
    },
    async read_to_string(path:string,map_err?:(e:string)=>string){
      try{
        const data=await Promise.try(read,path);
        if(!Buffer.isBuffer(data))throw Error("expected a byte buffer");
        return checked(data);
      }catch(e){if(map_err)throw map_err(String(e));throw e;}
    },
    OpenOptions
  },
  process:{exit(code:number):never{return process.exit(code);}},
  len(s:string){return Buffer.byteLength(s);},
  bytes(s:string){return Buffer.from(s);},
  is_empty(data:Uint8Array){return !Number(data.length);},
  splitBytes(data:Uint8Array,sep:number){return new SplitBytes(data,sep);},
  split(text:string,sep:string){return new SplitText(text,sep);},
  to_ascii_uppercase(text:string){return text.replace(/[a-z]/g,c=>c.toUpperCase());},
  eprintln(pattern:string,...args:(number|string)[]){
    let i=0;
    console.error(pattern.replaceAll("{}",()=>String(args[i++])));
  },
  unwrapIndex,report,Slice,File
};

class SplitBytes{
  #next=0;
  readonly #data:Uint8Array;
  readonly #length:number;
  readonly #sep:number;
  constructor(data:Uint8Array,sep:number){this.#data=data;this.#sep=sep;this.#length=Number(data.length);}
  next(){
    const i=this.#next;
    if(i>this.#length)return null;
    const end=Number(Buffer.prototype.indexOf.call(this.#data,this.#sep,i));
    this.#next=(end<0?this.#length:end)+1;
    return Uint8Array.prototype.subarray.call(this.#data,i,this.#next-1);
  }
}
class SplitText{
  #next=0;
  constructor(private text:string,private sep:string){}
  next(){
    const i=this.#next;
    if(i>this.text.length)return null;
    const end=this.text.indexOf(this.sep,i);
    this.#next=(end<0?this.text.length:end)+this.sep.length;
    return this.text.slice(i,end<0?this.text.length:end);
  }
}

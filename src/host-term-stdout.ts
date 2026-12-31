// Unix Always keeps ANSI bytes intact. All handles share Stdout's line
// buffer, including unfinished lines from a different write_all call.
import {settled,writeSome} from "./host-fs-sync";

type Bytes=readonly number[]|Uint8Array;
const pending:number[]=[];
const capacity=1024;
function write(fd:number,bytes:Bytes,start:number,end:number,buffered:boolean){
  let offset=start;
  const data=new Uint8Array(bytes);
  try{
    while(offset<end){
      try{
        const n=Number(writeSome(fd,data,offset,end-offset));
        if(!n)throw Error("failed to write whole buffer");
        offset+=n;
      }catch(e){
        if(e instanceof Error&&Reflect.get(e,"code")==="EINTR")continue;
        throw e;
      }
    }
  }finally{
    if(buffered)pending.splice(0,offset-start);
  }
}
function flush(){
  if(pending.length)write(1,pending,0,pending.length,true);
}
function buffer(bytes:Bytes,start:number,end:number){
  if(end-start>capacity-pending.length)flush();
  if(end-start>=capacity)write(1,bytes,start,end,false);
  else for(let i=start;i<end;i++)pending.push(bytes[i]!);
}
class WriteResult{
  readonly #fault:Error|null;
  constructor(error:Error|null){this.#fault=error;}
  get ok(){return this.#fault===null;}
  is_ok(){return this.ok;}
  unwrap(){if(this.#fault)throw this.#fault;}
}
const success=new WriteResult(null);
class RawStdout{
  write_all(bytes:Bytes):WriteResult{
    try{
      let end=bytes.length;
      while(end&&bytes[end-1]!==10)end--;
      if(!end){
        if(pending.length&&pending[pending.length-1]===10)flush();
      }else if(!pending.length)write(1,bytes,0,end,false);
      else{
        buffer(bytes,0,end);
        flush();
      }
      buffer(bytes,end,bytes.length);
      return success;
    }catch(e){
      if(e instanceof Error)return new WriteResult(e);
      throw e;
    }
  }
  flush():WriteResult{
    try{flush();return success;}
    catch(e){
      if(e instanceof Error)return new WriteResult(e);
      throw e;
    }
  }
}
let registered=false;
export function stdout(){
  if(!registered){
    const subscribe:NodeJS.Process["once"]=Reflect.get(process,"once");
    settled(Promise.try(Reflect.apply,subscribe,process,["exit",cleanup]));
    registered=true;
  }
  return new RawStdout();
}
// As in std::io::cleanup, run once at program shutdown. Dropping an
// individual handle does not flush a partial line from another handle.
export function cleanup(){stdout().flush();}

export function bytes(text:string){return Array.from(Buffer.from(text));}
export function eprintln(format:string,path:string){
  const text=format.replace("{}",()=>path)+"\n";
  write(2,bytes(text),0,Buffer.byteLength(text),false);
}

export namespace anstream {
  export class Stdout {
    private constructor(private raw:RawStdout){}
    static always(raw:RawStdout){return new Stdout(raw);}
    as_inner(){return this.raw;}
    into_inner(){return this.raw;}
    write_all(bytes:Bytes){return this.raw.write_all(bytes);}
    flush(){return this.raw.flush();}
  }
}

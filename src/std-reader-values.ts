// Scope file descriptors explicitly. A BufReader consumes its File, and
// the line iterator releases it at EOF, on break, or on a thrown error.
import {$Buffered,$InputFile,$openFile} from "./std-reader";
import {$pathCall} from "./std-file";
import type {Result} from "./compat";
import {IoError,IoKind,nativeResult,type Native} from "./std-io-values";
import {text,type Input} from "./std-path-values";

class Ready{
  readonly ok=true;
  constructor(readonly value:$InputFile){}
}
class Failed<E>{
  readonly ok=false;
  constructor(readonly error:E){}
}
class Opened<Ok extends boolean>{
  private constructor(readonly ok:Ok,private readonly item:$InputFile|null,private readonly reason:IoError|null){}
  static success(item:$InputFile){return new Opened(true,item,null);}
  static failure(error:IoError){return new Opened(false,null,error);}
  get value(){
    if(!this.item)throw TypeError("no file on Err");
    return this.item;
  }
  get error(){
    if(!this.reason)throw TypeError("no error on Ok");
    return this.reason;
  }
  unwrap(){return this.expect("called Result::unwrap() on an Err value");}
  expect(msg:string){if(!this.ok)throw Error(msg+": "+this.error.debug());return this.value;}
  map_err<E>(fn:(err:IoError)=>E):Result<$InputFile,E>{
    return this.ok?new Ready(this.value):new Failed(fn(this.error));
  }
}
const Line=nativeResult<string>();
export class File{
  constructor(private readonly handle:$InputFile){}
  static open(input:Input):Opened<true>|Opened<false>{
    const name=text(input);
    if(name.includes("\0"))return Opened.failure(IoError.new(IoKind.InvalidInput,"file name contained an unexpected NUL byte"));
    try{return Opened.success(new $InputFile(Number($pathCall(name,$openFile))));}
    catch(e){return Opened.failure(IoError.system(e));}
  }
  into_inner(){
    if(this.handle.fd<0)throw Error("moved file");
    const file=new $InputFile(this.handle.fd);
    this.handle.fd=-1;
    return file;
  }
  [Symbol.dispose](){void this.handle.close();}
}

export interface BufRead {lines():Lines;}
export class BufReader implements BufRead{
  private readonly buffer:$Buffered;
  private moved=false;
  private constructor(private readonly file:$InputFile){this.buffer=$Buffered.new(file);}
  static new(file:File){if(!(file instanceof File))throw Error("expected File");return new BufReader(file.into_inner());}
  [Symbol.dispose](){void this.file.close();}
  lines(){
    if(this.moved)throw Error("moved reader");
    this.moved=true;
    return new Lines(this.buffer,this.file);
  }
}

class Lines{
  constructor(private readonly buffer:$Buffered,private readonly file:$InputFile){}
  private next():Native<string>|null{
    for(;;){
      try{
        const line=this.buffer.nextLine(true);
        if(line===null)return null;
        return line.error===null?Line.success(line.value!):Line.failure(IoError.new(IoKind.InvalidData,line.error));
      }catch(e){
        const error=IoError.system(e);
        if(error.kind()!==IoKind.Interrupted)return Line.failure(error);
      }
    }
  }
  *[Symbol.iterator](){
    try{for(let line=this.next();line!==null;line=this.next())yield line;}
    finally{void this.file.close();}
  }
  *enumerate(){
    let i=0;
    for(const line of this)yield {index:i++,line};
  }
}

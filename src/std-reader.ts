import {openSync as $openSync, readSync as $readSync, closeSync as $closeSync} from "node:fs";
import {$message, $resultType, $pathCall} from "./std-file";
import {$decodeUTF8} from "./std-file-bytes";
import {$String} from "./std-lines";

// Keep std::fs::File::open synchronous. BufReader works on a bounded
// read buffer; only a line that crosses the buffer needs a larger allocation.
// openSync defaults to read-only when passed just the filename.
export const $openFile=$openSync as (path:string)=>number;
const $readFile:(fd:number,bytes:Uint8Array,at:number,count:number,position:null)=>number=$readSync;
const $closeFile:(fd:number)=>void=$closeSync;
const $Opened=$resultType(),$LineRead=$resultType(),$ByteRead=$resultType(),$LineSize=$resultType();
export function $fd(result:InstanceType<typeof $Opened<$InputFile,string>>){
    if(!(result instanceof $Opened))throw TypeError("expected File result");
    return result;
}
export class $InputFile {
    constructor(public fd:number){}
    async close(){
        if(this.fd<0)return;
        const fd=this.fd;
        this.fd=-1;
        // Promise.try invokes closeSync now, before yielding to the caller.
        try{await Promise.try($closeFile,fd);}catch{/* Rust Drop ignores close errors. */}
    }
}
export class $Buffered {
    private bytesRead=0;
    private pos=0;
    private capacity=8192;
    private storage=new Uint8Array(this.capacity);
    private constructor(private readonly file:$InputFile){}
    static new(file:$InputFile){return new $Buffered(file);}
    private fill(){
        if(this.file.fd<0)return false;
        if(this.pos>0){
            if(this.pos!==this.bytesRead)Uint8Array.prototype.copyWithin.call(this.storage,0,this.pos,this.bytesRead);
            this.bytesRead-=this.pos;
            this.pos=0;
        }
        if(this.capacity===this.bytesRead){
            this.capacity*=2;
            const next=new Uint8Array(this.capacity);
            next.set(this.storage);
            this.storage=next;
        }
        const n=Number(Reflect.apply($readFile,undefined,[this.file.fd,this.storage,this.bytesRead,this.capacity-this.bytesRead,null]));
        if(n===0){this.file.close();return false;}
        this.bytesRead+=n;
        return true;
    }
    *bytes(){
        try{
            do{
                while(this.pos<this.bytesRead){
                    const b=Number(this.storage[this.pos++]);
                    yield new $ByteRead<number,string>(b,null);
                }
            }while(this.fill());
        }catch(error){yield new $ByteRead<number,string>(undefined,$message(error));}
        finally{this.file.close();}
    }
    nextLine(strip:boolean){
        if(this.file.fd<0)return null;
        let start=this.pos,end=this.bytesRead,endStart=this.pos;
        for(;;){
            const valid=Uint8Array.prototype.subarray.call(this.storage,0,this.bytesRead);
            const lf=Number(Uint8Array.prototype.indexOf.call(valid,10,start));
            if(lf>=0&&lf<this.bytesRead){
                this.pos=lf+1;
                end=strip?lf-Number(lf>endStart&&this.storage[lf-1]===13):this.pos;
                break;
            }
            start=this.bytesRead-this.pos;
            endStart=0;
            if(!this.fill()){
                if(!this.bytesRead)return null;
                this.pos=end=this.bytesRead;
                break;
            }
        }
        const bytes=Uint8Array.prototype.subarray.call(this.storage,endStart,end);
        try{return new $LineRead<string,string>($decodeUTF8(bytes),null);}
        catch{return new $LineRead<string,string>(undefined,"stream did not contain valid UTF-8");}
    }
    read_line(buffer:$String){
        if(!(buffer instanceof $String))throw TypeError("expected String");
        try{
            const line=this.nextLine(false);
            if(!line)return new $LineSize<number,string>(0,null);
            if(line.error!==null)return new $LineSize<number,string>(undefined,line.error);
            const text=line.value!;
            buffer.text+=text;
            return new $LineSize<number,string>(Number(Buffer.byteLength(text)),null);
        }catch(error){return new $LineSize<number,string>(undefined,$message(error));}
    }
    *lines(){
        try{
            for(;;){
                const line=this.nextLine(true);
                if(line===null)return;
                yield line;
            }
        }catch(error){yield new $LineRead<string,string>(undefined,$message(error));}
        finally{this.file.close();}
    }
}
export const $fs={File:{
    open(path:string){
        try{
            if(path.includes("\0"))return new $Opened<$InputFile,string>(undefined,"file name contained an unexpected NUL byte");
            const fd=Number($pathCall(path,$openFile));
            return new $Opened<$InputFile,string>(new $InputFile(fd),null);
        }catch(error){return new $Opened<$InputFile,string>(undefined,$message(error));}
    }
}};
export const $ioLib={BufReader:$Buffered,Read:$Buffered,BufRead:$Buffered};

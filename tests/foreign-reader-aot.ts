import {link} from "../output/rustc_codegen_llvm/src/back/archive";
import {type llvm,type ObjectReader,Slice,io,Ok,Err} from "../output/rustc_codegen_llvm/src/back/archive.api";

class Session {constructor(readonly name:string){}}
class Archive {
    readonly entries:string[]=[];
    readonly src_archives:string[]=[];
    constructor(readonly sess:Session,readonly object_reader:ObjectReader){}
}
const Builder={
    new(sess:Session,reader:ObjectReader){return new Archive(sess,reader);}
};
const defaults={get_xcoff_member_alignment(buf:Slice){return buf.len()+3;}};
type Args=Parameters<llvm["LLVMRustGetSymbols"]>;

// Exercise every branch of the Rust callback ABI. The external implementation
// controls when to emit a name, abort a walk or report a foreign diagnostic.
export class Calls implements llvm {
    mode=0;
    readonly calls:string[]=[];
    readonly names:Uint8Array[]=[new Uint8Array([0xff,0,0x41]),new Uint8Array([0xf0,0x9f,0xa6,0x80,0])];
    check(ptr:Uint8Array,len:number,method:string){
        if(len!==ptr.length)throw Error("invalid length");
        this.calls.push(method+len);
    }
    LLVMRustGetSymbols(ptr:Uint8Array,len:number,state:Args[2],visit:Args[3],report:Args[4]){
        this.check(ptr,len,"s");
        if(this.mode===1)return report(new Uint8Array([65,255,0]));
        for(const data of this.names){
            const error=visit(state,data);
            if(error!==null)return error;
        }
        return null;
    }
    LLVMRustIs64BitSymbolicFile(ptr:Uint8Array,len:number){
        this.check(ptr,len,"w");return true;
    }
    LLVMRustIsECObject(ptr:Uint8Array,len:number){
        this.check(ptr,len,"e");return false;
    }
    LLVMRustIsAnyArm64Coff(ptr:Uint8Array,len:number){
        this.check(ptr,len,"a");return true;
    }
}

export function run(){
    const calls=new Calls(),factory=link(calls,Builder,defaults),sess=new Session("archive 🦀");
    const a=factory.new_archive_builder(sess),reader=a.object_reader;
    if(a.sess!==sess||factory.new_archive_builder(sess).object_reader!==reader)throw Error("static reader identity");
    const buf=new Slice(new Uint8Array([65,66,67]));
    if(!reader.is_64_bit_object_file(buf)||reader.is_ec_object_file(buf)||!reader.is_any_arm64_coff(buf)||
        reader.get_xcoff_member_alignment(buf)!==6)throw Error("predicate");
    let reject=false;
    const seen:string[]=[],failure=io.Error.other("rejected 🦀");
    const f=(s:Slice):io.Result<void>=>{
        seen.push(Uint8Array.prototype.join.call(s.as_ptr(),"."));
        return reject?Err(failure):Ok(undefined);
    };
    if(!reader.get_symbols(buf,f).value)throw Error("walk");
    reject=true;
    if(reader.get_symbols(buf,f).error!==failure)throw Error("lost callback error");
    calls.mode=1;
    const diagnostic=reader.get_symbols(buf,f).error.message;
    if(!reader.get_symbols(new Slice(new Uint8Array([0xde,0xce,0x17,0x0b])),f).value)throw Error("bitcode wrapper");
    if(!reader.get_symbols(new Slice(new Uint8Array([66,67,0xc0,0xde,0])),f).value)throw Error("raw bitcode");
    return [calls.calls.join(","),seen.join(","),diagnostic].join("/");
}
if(import.meta.main)console.log(run());

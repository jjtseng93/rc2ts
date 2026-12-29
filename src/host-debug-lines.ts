// Unix paths are bytes. Only the invalid-filename diagnostic goes through
// display(), which renders ill-formed UTF-8 lossily.
import {SESSION_GLOBALS} from "./text-symbol";
export {debug} from "./linked";
export type SyntaxContext=number;
export type ExpnIndex=number;
export type LocalExpnId=ExpnIndex;
export type CrateNum=number;
export const LOCAL_CRATE=0;
export interface Span{lo():number;ctxt():SyntaxContext}
export type ExpnData={call_site:Span;collapse_debuginfo:boolean};
export type Option<T>=T|null;
export const None=null;
export function Some<T>(value:T){return value;}
export type bool=boolean;
export type Data<Id>={
    local_expn_data:ReadonlyMap<number,ExpnData>;
    foreign_expn_data:{get(id:Id):ExpnData};
    syntax_context_data:readonly {outer_expn:Id}[];
};

type SessionGlobals=ReturnType<typeof SESSION_GLOBALS.get>;
class Exclusive<T>{
    private locked=false;
    constructor(private readonly value:T){}
    borrow_mut(){
        if(this.locked)throw Error("nested mutable borrow of hygiene data");
        this.locked=true;
        return this.value;
    }
    with<R>(run:(s:{hygiene_data:Exclusive<T>})=>R){
        if(this.locked)throw Error("nested mutable borrow of hygiene data");
        try{return run({hygiene_data:this});}finally{this.locked=false;}
    }
}
// Only explicitly installed session data are available. The ordinary
// symbol-only SESSION_GLOBALS keeps its original shape and lifetime.
export class Session<T>{
    private readonly data=new WeakMap<SessionGlobals,Exclusive<T>>();
    bind(globals:SessionGlobals,value:T){
        if(this.data.has(globals))throw Error("duplicate hygiene data for session");
        this.data.set(globals,new Exclusive(value));
    }
    with_session_globals<R>(run:(s:{hygiene_data:Exclusive<T>})=>R){
        const lock=this.data.get(SESSION_GLOBALS.get());
        if(!lock)throw Error("missing session hygiene data");
        return lock.with(run);
    }
}

export class OsStr{
    readonly #data:Uint8Array;
    constructor(data:Uint8Array){this.#data=data;}
    as_bytes(){return this.#data;}
}
export enum Component{RootDir,CurDir,ParentDir,Normal}
type Part={kind:Component;value:OsStr};
class Components{
    readonly #bytes:Uint8Array;
    #end:number;
    constructor(bytes:Uint8Array){this.#bytes=bytes;this.#end=bytes.length;}
    private trim(end:number){
        while(end>1){
            if(this.#bytes[end-1]===47){end--;continue;}
            if(this.#bytes[end-1]===46&&this.#bytes[end-2]===47){end--;continue;}
            break;
        }
        return end;
    }
    next_back():Part|null{
        const hi=this.trim(this.#end);
        if(!hi)return null;
        let lo=hi;
        while(lo>0&&this.#bytes[lo-1]!==47)lo--;
        let kind=Component.Normal;
        if(lo===hi){lo=0;kind=Component.RootDir;}
        else if(this.#bytes[lo]===46){
            if(hi-lo===1)kind=Component.CurDir;
            else if(hi-lo===2&&this.#bytes[lo+1]===46)kind=Component.ParentDir;
        }
        this.#end=this.trim(lo);
        return {kind,value:new OsStr(this.#bytes.subarray(lo,hi))};
    }
    as_path(){return new Path(this.#bytes.subarray(0,this.trim(this.#end)));}
}
export function componentName(value:Part|null){
    if(!value)return "None";
    if(value.kind===Component.RootDir)return "Some(RootDir)";
    if(value.kind===Component.CurDir)return "Some(CurDir)";
    return "Some(ParentDir)";
}
const decoder=new TextDecoder("utf-8",{ignoreBOM:true});
export class Path{
    readonly #bytes:Uint8Array;
    constructor(bytes:Uint8Array){this.#bytes=bytes;}
    components(){return new Components(this.#bytes);}
    as_os_str(){return new OsStr(this.#bytes);}
    display(){return TextDecoder.prototype.decode.call(decoder,this.#bytes);}
}

export type CodeOffset=number;
export type FileId=number;
export type u64=bigint;
class Narrow{
    constructor(private readonly index:number){}
    unwrap(){return Number(this.index);}
}
class Wide{
    constructor(private readonly integer:bigint){}
    unwrap(){return BigInt(this.integer);}
}
export const u32={
    try_from(value:number){
        value=Number(value);
        if(value!==(value>>>0))throw RangeError("u32 overflow");
        return new Narrow(value);
    }
};
export const u64={
    try_from(value:number){
        if(!Number.isSafeInteger(value)||value<0)throw RangeError("invalid usize");
        return new Wide(BigInt(value));
    },
    from(value:number){
        return BigInt(u32.try_from(value).unwrap());
    },
};
export function assert_ne(a:number,b:number){if(a===b)throw Error("assertion failed: left != right");}
export class SourceLoc{
    private constructor(private readonly raw:number){}
    static new(value:number){return new SourceLoc(u32.try_from(value).unwrap());}
    bits(){return this.raw;}
    is_default(){return this.raw===0x7fff_ffff;}
}
export class MaybeRelSourceLoc{
    readonly location:number;
    constructor(v:number){this.location=Number(v);}
    as_abs(){
        if((this.location&0x8000_0000)!==0)throw Error("relative source location");
        return SourceLoc.new(this.location);
    }
}
export type MachSrcLoc={start:CodeOffset;end:CodeOffset;loc:MaybeRelSourceLoc};
export interface Context{
    compiled_code():{unwrap():{buffer:{
        total_size():CodeOffset;
        get_srclocs_sorted():readonly MachSrcLoc[];
    }}};
}
export type LineString={String:Uint8Array}|{LineStringRef:number};
export interface LineStringTable{add(bytes:Uint8Array):number}
export const LineString={
    String(bytes:Uint8Array):LineString{return {String:bytes};},
    new(val:Uint8Array,encoding:{version:number},line_strings:LineStringTable):LineString{
        const value=new Uint8Array(val);
        return encoding.version<=4?{String:value}:{LineStringRef:line_strings.add(value)};
    }
};
export class FileInfo{
    timestamp=0n;
    size=0n;
    md5=new Uint8Array(16);
    source:Option<LineString>=None;
    static default(){return new FileInfo();}
}

// StableSourceFileId and SourceFileHash have value equality. Include
// the algorithm and every byte of the hash field, even the unused tail.
type FileKey=readonly [bigint,{kind:number;value:Uint8Array}];
class FileEntry{
    constructor(private readonly map:Map<bigint,FileId>,private readonly key:bigint){}
    or_insert_with(create:()=>FileId){
        const id=this.map.get(this.key);
        if(id!==undefined)return id;
        const value=create();
        this.map.set(this.key,value);
        return value;
    }
}
export class FileCache{
    private readonly data=new Map<bigint,FileId>();
    entry([id,hash]:FileKey){
        id=BigInt(id);
        if(id!==BigInt(BigInt.asUintN(128,id))||hash.value.length!==32||hash.kind!==(hash.kind&255)){
            throw RangeError("invalid source file key");
        }
        let key=(id<<8n)|BigInt(hash.kind);
        for(let i=0;i<32;i++)key=(key<<8n)|BigInt(hash.value[i]);
        return new FileEntry(this.data,key);
    }
}
type Location=[FileId,u64,u64];
export class LocationSet{
    private readonly rows:Location[]=[];
    private readonly index=new Map<bigint,number>();
    insert_full([file,line,column]:Location):[number,boolean]{
        line=BigInt(line);column=BigInt(column);
        if(!Number.isSafeInteger(file)||file<0||line!==BigInt(BigInt.asUintN(64,line))||column!==BigInt(BigInt.asUintN(64,column))){
            throw RangeError("invalid file coordinates");
        }
        const key=BigInt(file)<<128n|line<<64n|column;
        const old=this.index.get(key);
        if(old!==undefined)return [old,false];
        const slot=this.rows.length;
        this.index.set(key,slot);
        this.rows.push([file,line,column]);
        return [slot,true];
    }
    get(index:number){
        if(index<0||index>=this.rows.length)throw RangeError("source location index");
        const row=this.rows.at(index);
        if(!row)throw RangeError("source location index");
        return row;
    }
}
export class Text{
    constructor(private readonly data:string){
        if(!data.isWellFormed())throw Error("invalid Unicode string");
    }
    as_bytes(){return this.into_bytes();}
    into_bytes(){return new Uint8Array(Buffer.from(this.data));}
}
export function copy_from_slice(dest:Uint8Array,src:Uint8Array){
    if(src.length!==dest.length)throw RangeError("copy_from_slice length mismatch");
    dest.set(src);
}

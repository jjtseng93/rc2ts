import {$fileBytes, $decodeUTF8} from "./std-file-bytes";
import {$quoted} from "./std-debug";
// Keep Display text available to user handlers. Only a Result escaping
// through main uses the optional preformatted Debug representation.
export function $errorDebug(reason:string):string{
    const at=reason.lastIndexOf(" (os error ");
    let message=JSON.stringify(reason);
    if(at>=0&&reason.endsWith(")")){
        const code=Number(reason.slice(at+11,-1));
        const kind=code===2?"NotFound":code===13?"PermissionDenied":code===20?"NotADirectory":code===21?"IsADirectory":"Uncategorized";
        message="Os { code: "+code+", kind: "+kind+", message: "+JSON.stringify(reason.slice(0,at))+" }";
    }else if(reason==="stream did not contain valid UTF-8"){
        message="Error { kind: InvalidData, message: "+message+" }";
    }
    return message;
}
// Native file results keep a separate storage shape from user-defined
// results. AOT can then distinguish a decoded string from a user record.
export function $resultType() {
    return class Result<T, E> {
        constructor(readonly value: T | undefined, readonly error: E | null, readonly debug?:string) {}
        is_ok() { return this.error === null; }
        is_err() { return this.error !== null; }
        err() { return this.error; }
        try(): T {
            if(!(this instanceof Result))throw TypeError("expected Result");
            if(this.error!==null)throw this.debug??$errorDebug(String(this.error));
            return this.value!;
        }
        unwrap(): T {
            if(!(this instanceof Result))throw TypeError("expected Result");
            return this.expect("called Result::unwrap() on an Err value");
        }
        expect(message: string): T {
            if (this.error !== null) return $panic(message + ": " + String(this.error));
            return this.value!;
        }
        unwrap_or_else(f: (e: E) => T): T {
            return this.error === null ? this.value! : f(this.error);
        }
    };
}
function $panic(message: string): never {
    console.error("thread 'main' panicked: " + message);
    return globalThis.process.exit(101);
}
export function $at<T>(items: ArrayLike<T>, i: number): T {
    if (!(i >= 0 && i < items.length)) return $panic("index out of bounds: the len is " + items.length + " but the index is " + i);
    return items[i];
}
export function $slice<T>(items: readonly T[], start: number, end = items.length): T[] {
    if (!(start >= 0 && start <= end && end <= items.length)) return $panic("slice index out of bounds");
    return items.slice(start, end);
}
// A borrowed numeric slice aliases the caller's vector. Keep bounds
// relative to this view when it is sliced again, including empty views.
export class $Slice<T extends number> {
    constructor(readonly items:T[],readonly start=0,readonly end=items.length){
        if(!(start>=0 && start<=end && end<=items.length)) $panic("slice index out of bounds");
    }
    len(){return this.end-this.start;}
    is_empty(){return this.start===this.end;}
    view(start:number,end=this.len()){
        if(!(start>=0 && start<=end && end<=this.len())) $panic("slice index out of bounds");
        return new $Slice(this.items,this.start+start,this.start+end);
    }
    get(i:number):T{
        if(!(i>=0 && i<this.len()))return $panic("index out of bounds");
        return this.items.at(this.start+i)!;
    }
    swap(i:number,j:number){
        const a=this.get(i), b=this.get(j);
        const left=this.start+i, right=this.start+j;
        this.items.fill(b,left,left+1);
        this.items.fill(a,right,right+1);
    }
    *[Symbol.iterator](){for(let i=0;i<this.len();i++)yield this.get(i);}
}
export function $mut<T extends number>(items:T[],start?:number,end?:number){
    return new $Slice(items,start,end);
}
const $FileResult = $resultType();
type $File<T> = InstanceType<typeof $FileResult<T, string>>;
export function $io<T>(result: $File<T>): $File<T> {
    if (!(result instanceof $FileResult)) throw TypeError("expected a file result");
    return result;
}
export function $message(error: unknown) {
    if (typeof error !== "object" || !error) return String(error);
    const code = Reflect.get(error, "code");
    // Bun reports errno 0 for a directory read. Normalize common system
    // errors before Display, without including a second copy of the path.
    if (code === "EISDIR") return "Is a directory (os error 21)";
    if (code === "ENOENT") return "No such file or directory (os error 2)";
    if (code === "ENOTDIR") return "Not a directory (os error 20)";
    if (code === "EACCES") return "Permission denied (os error 13)";
    return String(error);
}
// Bun recognizes Map.getOrInsertComputed as a synchronous, one-argument
// native callback boundary. The path is the only argument, unlike map()
// which supplies index and array as extra options to node:fs. Use one slot
// per request. A later syscall must see renames and changes in file kind.
export function $pathCall<T>(path:string,fn:(path:string)=>T):T{
    const request=new Map<string,T>();
    return request.getOrInsertComputed(path,fn);
}
function $argument(arg:string,index:number){
    // A standalone Bun executable exposes the embedded source at argv[1].
    // Match the caller's argv[0], leaving every subsequent argument intact.
    return index===1 && String(arg).startsWith("/$bunfs/") ? String(globalThis.process.argv0) : String(arg);
}
export const std = {
    env: {
        args() { return {
            // Rust starts at the program name, one slot past Bun's launcher.
            // Take one typed snapshot at the boundary for either consumer.
            *[Symbol.iterator]() {
                const args = Array.from(Bun.argv, $argument);
                for (let i = 1; i < args.length; i++) yield args[i];
            },
            nth(index:number) {
                const at=index+1,raw=Reflect.get(Bun.argv,at);
                const value=typeof raw==="string"?$argument(raw,at):undefined;
                return {ok_or(message:string){
                    return value===undefined?new $FileResult<string,string>(undefined,message,$quoted(message)):
                        new $FileResult<string,string>(value,null);
                }};
            },
            collect() {
                const args = Array.from(Bun.argv, $argument);
                Array.prototype.shift.call(args);
                return args;
            },
        }; },
        var(name: string): $File<string> {
            const value = Reflect.get(Bun.env, name);
            return typeof value === "string" ? new $FileResult<string, string>(value, null) : new $FileResult<string, string>(undefined, "environment variable not found");
        },
    },
    process: {exit(code: number): never { return globalThis.process.exit(code); }},
    fs: {
        async read(path:string):Promise<$File<Uint8Array>>{
            if(path.includes("\0"))return new $FileResult<Uint8Array,string>(undefined,"file name contained an unexpected NUL byte");
            try{return new $FileResult<Uint8Array,string>(await $fileBytes(path),null);}
            catch(error){return new $FileResult<Uint8Array,string>(undefined,$message(error));}
        },
        async read_to_string(path: string): Promise<$File<string>> {
            if (path.includes("\0")) return new $FileResult<string, string>(undefined, "file name contained an unexpected NUL byte");
            let bytes: Uint8Array;
            try { bytes = await $fileBytes(path); }
            catch (error) { return new $FileResult<string, string>(undefined, $message(error)); }
            try { return new $FileResult<string, string>($decodeUTF8(bytes), null); }
            catch { return new $FileResult<string, string>(undefined, "stream did not contain valid UTF-8"); }
        },
    },
};

const $ParsedSize=$resultType();
export function $parseSize(text:string){
    if(/^\+?[0-9]+$/.test(text)){
        const n=Number(text);
        if(Number.isSafeInteger(n))return new $ParsedSize<number,string>(n,null);
        return new $ParsedSize<number,string>(undefined,"number too large to fit in target type");
    }
    return new $ParsedSize<number,string>(undefined,text.length?"invalid digit found in string":"cannot parse integer from empty string");
}

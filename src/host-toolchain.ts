// Unix lexical paths are selected by the compiler cfg, independent of the machine running Bun.
import {None} from "./std-checked";
export {None};
export function Some<T>(v:T):T{return v;}

export type str=string;
export type Result<T,E>={ok:true,value:T}|{ok:false,error:E};
export function Ok<T>(value:T){return {ok:true as const,value};}
export function Err<E>(error:E){return {ok:false as const,error};}
export function bug(message:string):never{throw Error(message);}
export const char={is_numeric(c:string){return /^\p{Number}$/u.test(c);}};
class Fallback{
    constructor(private readonly fallback:string|null){}
    unwrap_or(s:string){return this.fallback??s;}
}
class Chars {
    constructor(private readonly charsText:string){}
    chars(){return this;}
    all(f:(c:string)=>boolean){
        for(const c of this.charsText)if(!f(c))return new Truth(false);
        return new Truth(true);
    }
}
class Truth{
    constructor(private readonly condition:boolean){}
    then_some(s:string){return this.condition?s:null;}
}
class Split{
    constructor(private readonly source:string,private readonly at:number,private readonly n:number){}
    and_then(f:(lhs:string,rhs:Chars)=>string|null){
        return new Fallback(this.at<0?null:f(this.source.slice(0,this.at),new Chars(this.source.slice(this.at+this.n))));
    }
}
export function str(text:string){
    return new Str(text);
}
class Str{
    constructor(private readonly raw:string){}
    rsplit_once(sep:string){return new Split(this.raw,this.raw.lastIndexOf(sep),sep.length);}
}
class Stem{
    constructor(private readonly stem:string|null){}
    and_then(f:(s:FileName)=>string){
        if(this.stem===null)return this;
        return new Stem(f(new FileName(this.stem)));
    }
    unwrap_or_else(missing:()=>never){return this.stem??missing();}
}
class FileName{
    constructor(readonly fileName:string|null){}
    unwrap(){if(this.fileName===null)throw Error("missing file name");return this.fileName;}
    to_str(){return this.unwrap();}
}

export function Option<T>(value:T|null){return new Choice(value);}
class Choice<T>{
    constructor(private readonly hint:T|null){}
    unwrap_or(v:T):T{return this.hint??v;}
}

function checked(text:string){
    if(Buffer.from(text).toString()!==text)throw TypeError("expected UTF-8");
    return text;
}

// PathBuf::set_file_name removes the final normal component, then pushes
// its replacement. Preserve '..' and repeated separators inside the parent.
export class PathBuf{
    #text:string;
    get text(){return this.#text;}
    private constructor(text:string){this.#text=text;}
    static from(text:string){return new PathBuf(checked(text));}
    clone(){return new PathBuf(this.text);}
    private base(end=this.text.length){
        while(end>0){
            if(this.sep(this.text[end-1])){end--;continue;}
            if(this.text[end-1]==="."&&end>1&&this.sep(this.text[end-2])){end--;continue;}
            break;
        }
        return this.text.slice(0,end);
    }
    private sep(c:string){return c==="/";}
    private start(name:string){
        let i=name.length;
        while(i>0&&!this.sep(name[i-1]))i--;
        return i;
    }
    file_name(){
        const base=this.base(),name=base.slice(this.start(base));
        return new FileName(!name||name==="."||name===".."?None:name);
    }
    file_stem(){
        const name=this.file_name().fileName;
        if(name===null)return new Stem(null);
        const i=name.lastIndexOf(".");
        return new Stem(i<=0?name:name.slice(0,i));
    }
    set_file_name(s:string){
        checked(s);
        const base=this.base(),start=this.start(base);
        if(!this.file_name().fileName)throw Error("missing file name");
        const parent=this.base(start);
        const sep="/";
        this.#text=this.sep(s[0])?s:parent?parent+sep+s:start?this.text[0]+s:s;
    }
}
export type Option<T>=T|null;

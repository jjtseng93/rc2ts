export type str = string;
export type char = string;
export type usize = number;
export type u32 = number;
export type u8 = number;
export type i32 = number;
export type f64 = number;
export type bool = boolean;
export function char(byte:number){return String.fromCodePoint(byte);}
export function u8(c:char){return c.codePointAt(0)!&255;}
export function $inRange(c:char,lo:char,hi:char,inclusive=true){
    const n=c.codePointAt(0)!;
    return n>=lo.codePointAt(0)! && n<hi.codePointAt(0)!+Number(inclusive);
}
export type Vec<T> = T[];
export const Vec = {
    new<T = str>(): Vec<T> { return []; },
    is_empty<T>(items:ArrayLike<T>){return items.length===0;}
};
export function $iter<T>(items:readonly T[]){
    return {
        *[Symbol.iterator](){ for(const item of items)yield item; },
        map<U>(f:(item:T)=>U){
            return {
                *[Symbol.iterator](){ for(const item of items)yield f(item); },
                *enumerate(){
                    let i=0;
                    for(const item of items)yield [i++,f(item)] as const;
                }
            };
        },
        *enumerate(){
            let i=0;
            for(const item of items)yield [i++,item] as const;
        }
    };
}
export function* $range(start:number,end:number){
    for(let i=start;i<end;i++)yield i;
}

// Rust lines() strips CR only as part of CRLF. A lone CR is data, and
// the final LF doesn't introduce an additional empty line.
class $Lines {
    private start = 0;
    constructor(private readonly text: str) {}
    next(): str | null {
        const i = this.start, text = this.text;
        if (i >= text.length) return null;
        const end = text.indexOf("\n", i);
        if (end < 0) {
            this.start = text.length;
            return text.slice(i);
        }
        this.start = end + 1;
        return text.slice(i, end > i && text.charCodeAt(end - 1) === 13 ? end - 1 : end);
    }
    *[Symbol.iterator]() {
        for (let line = this.next(); line !== null; line = this.next()) yield line;
    }
    *enumerate() {
        let i = 0;
        for (let line = this.next(); line !== null; line = this.next()) yield [i++, line] as const;
    }
    count() {
        let n = 0;
        while (this.next() !== null) n++;
        return n;
    }
    collect() { return Array.from(this); }
}
export function $lines(text: str) { return new $Lines(text); }

// A str length is in UTF-8 bytes. A Chars iterator advances by Unicode
// scalar, even when JS stores a scalar as a surrogate pair.
class $Chars {
    constructor(private readonly text:string,private readonly limit=Number.MAX_SAFE_INTEGER){}
    count(){
        let n=0;
        for(const _ of this.text){if(n>=this.limit)break;n++;}
        return n;
    }
    take(n:number){return new $Chars(this.text,Math.min(n,this.limit));}
    map(project:(c:char)=>char){
        const text=this.text,limit=this.limit;
        return {collect(){
            let output="",n=0;
            for(const c of text){
                if(n++===limit)break;
                output+=project(c);
            }
            return output;
        }};
    }
    at(index:number){
        let i=0;
        if(index<this.limit)for(const c of this.text){if(i++===index)return c;}
        console.error("thread 'main' panicked: index out of bounds");
        return globalThis.process.exit(101);
    }
    collect(){
        if(this.limit>=this.text.length)return Array.from(this.text);
        const result:string[]=[];
        for(const c of this.text){if(result.length>=this.limit)break;result.push(c);}
        return result;
    }
    string(){
        if(this.limit>=this.text.length)return this.text;
        let end=0,n=0;
        for(const c of this.text){if(n++===this.limit)break;end+=c.length;}
        return this.text.slice(0,end);
    }
}
export const str={
    len(s:string){return Number(Buffer.byteLength(s));},
    is_empty(s:string){return s.length===0;},
    chars(s:string){return new $Chars(s);}
};

// &mut String has stable identity across read_line, push and clear.
// The payload remains an ordinary JS string for the native text methods.
export class $String {
    constructor(public text=""){}
    static new(){return new $String();}
    static from(text:string){return new $String(text);}
    chars(){return str.chars(this.text);}
    push(c:string){this.text+=c;}
    push_str(s:string){this.text+=s;}
    clear(){this.text="";}
}

export type str = string;
export function char(byte:number){return String.fromCodePoint(byte);}
export type Vec<T> = T[];
export const Vec = {new<T = str>(): Vec<T> { return []; }};
export function $iter<T>(items:readonly T[]){
    return {
        *[Symbol.iterator](){ for(const item of items)yield item; },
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

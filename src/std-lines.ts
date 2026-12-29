export type str = string;
export type Vec<T> = T[];
export const Vec = {new<T = str>(): Vec<T> { return []; }};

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

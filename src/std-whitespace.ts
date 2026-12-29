// Rust uses Unicode White_Space. ECMAScript trim also strips the BOM,
// and leaves NEXT LINE in place.
export function $trim_start(s: string) {
    return s.includes("\u0085") || s.includes("\uFEFF") ? s.replace(/^\p{White_Space}+/u, "") : s.trimStart();
}
export function $trim(s: string) {
    return s.includes("\u0085") || s.includes("\uFEFF") ? s.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "") : s.trim();
}
export function $split_whitespace(s: string) {
    return {count() {
        let n = 0;
        const word = /\P{White_Space}+/gu;
        while (RegExp.prototype.test.call(word, s)) n++;
        return n;
    }};
}

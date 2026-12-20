declare const Buffer: { byteLength(text:string):number };
class $str {
    constructor(readonly text: string) {}
    private index(byte: number) {
        let offset = 0;
        for (let i = 0; i < this.text.length;) {
            if (offset === byte) return i;
            const cp = this.text.codePointAt(i)!;
            offset += cp < 128 ? 1 : cp < 2048 ? 2 : cp < 65536 ? 3 : 4;
            i += cp < 65536 ? 1 : 2;
        }
        return offset === byte ? this.text.length : -1;
    }
    len() { return Number(Buffer.byteLength(this.text)); }
    is_char_boundary(byte: number) { return this.index(byte) >= 0; }
    slice(from: number, to = this.len()) {
        const lo = this.index(from), hi = this.index(to);
        if (lo < 0 || hi < lo) throw RangeError("invalid UTF-8 slice");
        return this.text.slice(lo, hi);
    }
}
export default $str;

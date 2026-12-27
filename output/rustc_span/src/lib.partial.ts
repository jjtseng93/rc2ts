import {FileName, BytePos, RelativeBytePos, StableSourceFileId, u32, Vec, OffsetOverflowError, cmp, Err, MutString, CharPos, usize, u8, assert, as_bytes, Bytes, FreezeLock, SourceFileLines} from "../../../src/source";

export interface MultiByteChar { pos: RelativeBytePos, bytes: u8 }
export interface NormalizedPos { pos: RelativeBytePos, diff: u32 }

export class SourceFile {
    static get MAX_FILE_SIZE() { return u32.MAX - 1; }
    constructor(public name: FileName, public src: string, public start_pos: BytePos, public normalized_source_len: RelativeBytePos, public unnormalized_source_len: u32, public lines: FreezeLock<SourceFileLines>, public multibyte_chars: Array<MultiByteChar>, public normalized_pos: Vec<NormalizedPos>, public stable_id: StableSourceFileId) {}
    public static new(name: FileName, input: string): SourceFile {
        let src = {str: input};
        let unnormalized_source_len = u32.try_from(Buffer.byteLength(src.str));
        if (unnormalized_source_len>SourceFile.MAX_FILE_SIZE) return Err(OffsetOverflowError);
        let normalized_pos = normalize_src(src);
        let stable_id = StableSourceFileId.from_filename_in_current_crate(name);
        let normalized_source_len = u32.try_from(Buffer.byteLength(src.str));
        if (normalized_source_len>SourceFile.MAX_FILE_SIZE) return Err(OffsetOverflowError);
        let [lines, multibyte_chars] = analyze_source_file(src.str);
        return new SourceFile(name, src.str, BytePos.from_u32(0), RelativeBytePos.from_u32(normalized_source_len), unnormalized_source_len, FreezeLock.frozen(SourceFileLines.Lines(lines)), multibyte_chars, normalized_pos, stable_id);
    }

    public absolute_position(pos:RelativeBytePos): BytePos {
        let self = this;
        return BytePos.from_u32(pos + self.start_pos);
    }

    public relative_position(pos:BytePos): RelativeBytePos {
        let self = this;
        return RelativeBytePos.from_u32(pos - self.start_pos);
    }

    public end_position(): BytePos {
        let self = this;
        return self.absolute_position(self.normalized_source_len);
    }

    public contains(byte_pos:BytePos): boolean {
        let self = this;
        return byte_pos>=self.start_pos && byte_pos<=self.end_position();
    }

    public is_empty(): boolean {
        let self = this;
        return self.normalized_source_len === 0;
    }

    public original_relative_byte_pos(pos:BytePos): RelativeBytePos {
        let self = this;
        pos = self.relative_position(pos);
        let i = self.normalized_pos.binary_search_by(np => cmp(np.pos, pos));
        let diff = i >= 0 ? self.normalized_pos.at(i).diff : i === -1 ? 0 : self.normalized_pos.at(-i - 2).diff;
        return RelativeBytePos.from_u32(pos + diff);
    }

    public normalized_byte_pos(offset:u32): BytePos {
        let self = this;
        let i = self.normalized_pos.binary_search_by(np => cmp((np.pos+np.diff), offset));
        let diff = i >= 0 ? self.normalized_pos.at(i).diff : i === -1 ? 0 : self.normalized_pos.at(-i - 2).diff;
        return BytePos.from_u32(self.start_pos + offset - diff);
    }

    bytepos_to_file_charpos(bpos: RelativeBytePos): CharPos {
        let self = this;
        let total_extra_bytes = 0;
        for (let mbc of self.multibyte_chars) {
            if (mbc.pos < bpos) {
                total_extra_bytes += (mbc.bytes as u32) - 1;
                assert((bpos as u32) >= (mbc.pos as u32) + (mbc.bytes as u32));
            } else {
                break;
            }
        }
        assert(total_extra_bytes <= (bpos as u32));
        return CharPos((bpos as usize) - (total_extra_bytes as usize));
    }
}

function normalize_src(src: MutString) {
    let normalized_pos = new Vec<NormalizedPos>();
    remove_bom(src, normalized_pos);
    normalize_newlines(src, normalized_pos);
    return normalized_pos;
}

function remove_bom(src: MutString, normalized_pos: Vec<NormalizedPos>) {
    if (src.str.startsWith('\u{feff}')) {
        src.str = src.str.slice(1);
        normalized_pos.push({pos: RelativeBytePos.from_u32(0), diff: 3});
    }
}

function normalize_newlines(src: MutString, normalized_pos: Vec<NormalizedPos>) {
    if (!src.str.includes('\r')) return;
    let buf = src.str;
    let gap_len = 0;
    let tail = buf;
    let cursor = 0;
    let original_gap = normalized_pos.last()?.diff ?? 0;
    for (;;) {
        let idx = tail.indexOf('\r\n', gap_len);
        if (idx === -1) idx = tail.length;
        let byte_len = Buffer.byteLength(tail.slice(gap_len, idx));
        tail = tail.slice(idx - gap_len);
        if (tail.length === gap_len) break;
        cursor += byte_len;
        gap_len += 1;
        normalized_pos.push({pos: RelativeBytePos.from_usize(cursor + 1), diff: original_gap + (gap_len as u32)});
    }
    let new_len = buf.length - gap_len;
    src.str = buf.replaceAll('\r\n', '\n');
    assert(src.str.length === new_len);
}

export function analyze_source_file(text: string): [RelativeBytePos[], MultiByteChar[]] {
    const src = as_bytes(text);
    let lines = [RelativeBytePos.from_u32(0)];
    let multi_byte_chars: MultiByteChar[] = [];
    analyze_source_file_generic(src, src.len(), 0, lines, multi_byte_chars);
    const last_line_start = lines.pop();
    if (last_line_start !== undefined) {
        const source_file_end = RelativeBytePos.from_usize(src.len());
        assert(source_file_end >= last_line_start);
        if (last_line_start !== source_file_end) lines.push(last_line_start);
    }
    return [lines, multi_byte_chars];
}

export function analyze_source_file_generic(src: Bytes, scan_len: usize, output_offset: RelativeBytePos, lines: RelativeBytePos[], multi_byte_chars: MultiByteChar[]): usize {
    assert(src.len() >= scan_len);
    let i = 0;
    const src_bytes = src;
    while (i < scan_len) {
        const byte = src_bytes.at(i);
        let char_len = 1;
        if (byte === 10) {
            const pos = RelativeBytePos.from_usize(i) + output_offset;
            lines.push(pos + 1);
        } else if (byte >= 128) {
            char_len = byte < 224 ? 2 : byte < 240 ? 3 : 4;
            const pos = RelativeBytePos.from_usize(i) + output_offset;
            assert(2 <= char_len && char_len <= 4);
            const mbc = { pos, bytes: char_len as u8 };
            multi_byte_chars.push(mbc);
        }
        i += char_len;
    }
    return i - scan_len;
}

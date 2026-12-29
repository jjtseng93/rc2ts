import * as analyze_source_file from "./analyze_source_file";
import {Option, FileName, BytePos, RelativeBytePos, StableSourceFileId, u32, Vec, OffsetOverflowError, cmp, Err, MutString, CharPos, usize, u8, assert, FreezeLock, SourceFileLines, Range, partition_point} from "../../../src/source";

export enum SourceFileHashAlgorithm { Md5, Sha1, Sha256, Blake3 }
export class SourceFileHash {
    private constructor(readonly kind: SourceFileHashAlgorithm, private readonly value=new ArrayBuffer(32)){}
    static new_in_memory(kind: SourceFileHashAlgorithm, src: string): SourceFileHash {
        let hash = new SourceFileHash(kind);
        let len = hash.hash_len();
        let value = new Uint8Array(hash.value,0,len);
        let data = src;
        switch(kind){
            case SourceFileHashAlgorithm.Md5:Bun.MD5.hash(data,value);break;
            case SourceFileHashAlgorithm.Sha1:Bun.SHA1.hash(data,value);break;
            case SourceFileHashAlgorithm.Sha256:Bun.SHA256.hash(data,value);break;
            default:throw RangeError("unsupported source hash algorithm");
        }
        return hash;
    }
    public hash_bytes():Readonly<Uint8Array>{
        let self=this;
        let len=self.hash_len();
        return new Uint8Array(self.value,0,len);
    }
    hash_len(){
        switch(this.kind){
            case SourceFileHashAlgorithm.Md5:return 16;
            case SourceFileHashAlgorithm.Sha1:return 20;
            case SourceFileHashAlgorithm.Sha256:case SourceFileHashAlgorithm.Blake3:return 32;
        }
    }
}

export interface MultiByteChar { pos: RelativeBytePos, bytes: u8 }
export interface NormalizedPos { pos: RelativeBytePos, diff: u32 }

export class SourceFile {
    static get MAX_FILE_SIZE() { return u32.MAX - 1; }
    constructor(public name: FileName, public src: string, public src_hash: Option<SourceFileHash>, public checksum_hash: Option<SourceFileHash>, public start_pos: BytePos, public normalized_source_len: RelativeBytePos, public unnormalized_source_len: u32, public readonly lines: FreezeLock<SourceFileLines>, public multibyte_chars: Array<MultiByteChar>, public normalized_pos: Vec<NormalizedPos>, public stable_id: StableSourceFileId) {}
    public static new(name: FileName, input: string, hash_kind?: SourceFileHashAlgorithm, checksum_hash_kind?: SourceFileHashAlgorithm): SourceFile {
        let src = {str: input};
        let src_hash = hash_kind === undefined ? undefined : SourceFileHash.new_in_memory(hash_kind,src.str);
        let checksum_hash = checksum_hash_kind === undefined ? undefined :
            checksum_hash_kind === hash_kind ? src_hash : SourceFileHash.new_in_memory(checksum_hash_kind,src.str);
        let unnormalized_source_len = u32.try_from(Buffer.byteLength(src.str));
        if (unnormalized_source_len>SourceFile.MAX_FILE_SIZE) return Err(OffsetOverflowError);
        let normalized_pos = normalize_src(src);
        let stable_id = StableSourceFileId.from_filename_in_current_crate(name);
        let normalized_source_len = u32.try_from(Buffer.byteLength(src.str));
        if (normalized_source_len>SourceFile.MAX_FILE_SIZE) return Err(OffsetOverflowError);
        let { _0: lines, _1: multibyte_chars } = analyze_source_file.analyze_source_file(src.str);
        return new SourceFile(name, src.str, src_hash, checksum_hash, BytePos.from_u32(0), RelativeBytePos.from_u32(normalized_source_len), unnormalized_source_len, FreezeLock.frozen(SourceFileLines.Lines(lines)), multibyte_chars, normalized_pos, stable_id);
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

    private starts: readonly RelativeBytePos[] | null = null;
    public line_starts() {
        return this.starts ??= [...this.lines.Lines];
    }
    public lookup_line(pos: RelativeBytePos): usize | null {
        return partition_point(this.line_starts(), x => x <= pos).checked_sub(1);
    }

    public line_bounds(line_index: usize): Range<BytePos> {
        let self = this;
        if (self.is_empty()) return Range(self.start_pos, self.start_pos);
        let lines = self.line_starts();
        assert(line_index < lines.length);
        if (line_index === lines.length - 1) {
            return Range(self.absolute_position(lines[line_index]), self.end_position());
        } else {
            return Range(self.absolute_position(lines[line_index]), self.absolute_position(lines[line_index + 1]));
        }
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

export function normalize_newlines(src: MutString, normalized_pos: Vec<NormalizedPos>) {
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

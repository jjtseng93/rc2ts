import {RealFileName, checked_add, usize, SourceFileAndBytePos, Result, OffsetOverflowError, Ok, RwLock, ReadGuard, MappedReadGuard, Arc, Option, MonotonicVec, UnhashMap, File, FileName, BytePos, StableSourceFileId, debug_assert_eq, FilePathMapping} from "../../../src/source";
import {SourceFile} from "./lib.partial";

export class RealFileLoader {
    async read_file(path: string): Promise<string> {
        let file = await File.open(path);
        if (!(file instanceof File)) throw TypeError();
        let size = file.metadata().len();
        if (size > SourceFile.MAX_FILE_SIZE) {
            throw RangeError("text files larger than " + SourceFile.MAX_FILE_SIZE + " bytes are unsupported");
        }
        let contents = await file.read_to_string();
        return Ok(contents);
    }
}

class SourceMapFiles {
    source_files = new MonotonicVec<Arc<SourceFile>>();
    stable_id_to_source_file = new UnhashMap<StableSourceFileId, Arc<SourceFile>>();
}

export class SourceMap {
    private files_ = new RwLock(new SourceMapFiles());
    private file_loader = new RealFileLoader();
    private path_mapping = new FilePathMapping();
    private working_dir: RealFileName = process.cwd();

    public async load_file(path: string): Promise<Arc<SourceFile>> {
        let self = this;
        let src = await self.file_loader.read_file(path);
        let filename = FileName.Real(self.path_mapping.to_real_filename(self.working_dir, path));
        return Ok(self.new_source_file(filename, src));
    }

    public source_file_by_stable_id(stable_id:StableSourceFileId): Option<Arc<SourceFile>> {
        let self = this;
        return self.files_.borrow().stable_id_to_source_file.get(stable_id);
    }

    register_source_file(file_id:StableSourceFileId, file:SourceFile): Result<Arc<SourceFile>, OffsetOverflowError> {
        let self = this;
        let files = self.files_.borrow_mut();
        let last_file = files.source_files.last();
        file.start_pos = BytePos.from_u32(last_file ? checked_add(last_file.end_position(), 1).ok_or(OffsetOverflowError) : 0);
        files.source_files.push(Arc.clone(file));
        files.stable_id_to_source_file.set(file_id, Arc.clone(file));
        return Ok(file);
    }

    public new_source_file(filename:FileName, src: string): Arc<SourceFile> {
        let self = this;
        try {
            return self.try_new_source_file(filename, src);
        } catch (error) {
            if (error instanceof RangeError) {
                throw RangeError("fatal error: rustc does not support text files larger than " + SourceFile.MAX_FILE_SIZE + " bytes");
            }
            throw error;
        }
    }

    try_new_source_file(filename:FileName, src: string): Result<Arc<SourceFile>, OffsetOverflowError> {
        let self = this;
        let stable_id = StableSourceFileId.from_filename_in_current_crate(filename);
        let lrc_sf = self.source_file_by_stable_id(stable_id);
        if (lrc_sf !== undefined) return Ok(lrc_sf);
        let source_file = SourceFile.new(filename, src);
        debug_assert_eq(source_file.stable_id, stable_id);
        return self.register_source_file(stable_id, source_file);
    }

    public lookup_source_file(pos:BytePos): Arc<SourceFile> {
        let self = this;
        let idx = self.lookup_source_file_idx(pos);
        return Arc.clone(self.files_.borrow().source_files.at(idx));
    }

    public lookup_byte_offset(bpos:BytePos): SourceFileAndBytePos {
        let self = this;
        let idx = self.lookup_source_file_idx(bpos);
        let sf = Arc.clone(self.files_.borrow().source_files.at(idx));
        let offset = bpos - sf.start_pos;
        return {sf, pos: offset};
    }

    public lookup_source_file_idx(pos:BytePos): usize {
        let self = this;
        return self.files_.borrow().source_files.partition_point(x => x.start_pos <= pos) - 1;
    }

    public files(): MappedReadGuard<MonotonicVec<Arc<SourceFile>>> {
        return ReadGuard.map(this.files_.borrow(), files => files.source_files);
    }
}

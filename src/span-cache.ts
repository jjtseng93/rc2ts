// Borrowed map views with an exclusive cached interval and inclusive file bounds.
import {read} from "./choice-head";
import type {Row} from "./item-syntax";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {spanCacheInputs} from "./span-cache-inputs";
import {need} from "./traversal-model";
import {visitorSource} from "./visitor-source";

function parse(row:Row){
  const a=read(row,`
pub struct @name<'@lt> {
    @source_map: &'@lt SourceMap,
    @file: Arc<SourceFile>,
    @line_bounds: Range<BytePos>,
    @line_number: usize,
}
impl<'@lt> @name<'@lt> {
    pub fn @new(@source_map: &'@lt SourceMap) -> @name<'@lt> {
        let @files = @source_map.files();
        let @first_file = Arc::clone(&@files[0]);
        @name {
            @source_map,
            @file: @first_file,
            @line_bounds: BytePos(0)..BytePos(0),
            @line_number: 0,
        }
    }
    #[inline]
    fn @pos_to_line(&self, @pos: BytePos) -> (Range<BytePos>, usize) {
        let @pos = self.@file.relative_position(@pos);
        let @line_index = self.@file.lookup_line(@pos).unwrap();
        let @line_bounds = self.@file.line_bounds(@line_index);
        let @line_number = @line_index + 1;
        (@line_bounds, @line_number)
    }
    #[inline]
    fn @update(&mut self, @new_file: Option<Arc<SourceFile>>, @pos: BytePos) {
        if let Some(@file) = @new_file {
            self.@file = @file;
        }
        (self.@line_bounds, self.@line_number) = self.@pos_to_line(@pos);
    }
    pub fn @byte_pos_to_line_and_col(
        &mut self,
        @pos: BytePos,
    ) -> Option<(Arc<SourceFile>, usize, RelativeBytePos)> {
        if self.@line_bounds.contains(&@pos) {
        } else {
            let @new_file = if !@file_contains(&self.@file, @pos) {
                Some(self.@file_for_position(@pos)?)
            } else {
                None
            };
            self.@update(@new_file, @pos);
        };
        let @col = RelativeBytePos(@pos.to_u32() - self.@line_bounds.start.to_u32());
        Some((Arc::clone(&self.@file), self.@line_number, @col))
    }
    pub fn @span_data_to_lines_and_cols(
        &mut self,
        @span_data: &SpanData,
    ) -> Option<(&SourceFile, usize, BytePos, usize, BytePos)> {
        let @lo_hit = self.@line_bounds.contains(&@span_data.lo);
        let @hi_hit = self.@line_bounds.contains(&@span_data.hi);
        if @lo_hit && @hi_hit {
            return Some((
                &self.@file,
                self.@line_number,
                @span_data.lo - self.@line_bounds.start,
                self.@line_number,
                @span_data.hi - self.@line_bounds.start,
            ));
        }
        let @new_file = if !@file_contains(&self.@file, @span_data.lo) {
            let @new_file = self.@file_for_position(@span_data.lo)?;
            if !@file_contains(&@new_file, @span_data.hi) {
                return None;
            }
            Some(@new_file)
        } else {
            if !@file_contains(&self.@file, @span_data.hi) {
                return None;
            }
            None
        };
        if !@lo_hit {
            self.@update(@new_file, @span_data.lo);
        }
        let @lo_line_bounds = &self.@line_bounds;
        let @lo_line_number = self.@line_number.clone();
        let (@hi_line_bounds, @hi_line_number) = if !self.@line_bounds.contains(&@span_data.hi) {
            self.@pos_to_line(@span_data.hi)
        } else {
            (self.@line_bounds.clone(), self.@line_number)
        };
        assert!(@span_data.lo >= @lo_line_bounds.start);
        assert!(@span_data.lo <= @lo_line_bounds.end);
        assert!(@span_data.hi >= @hi_line_bounds.start);
        assert!(@span_data.hi <= @hi_line_bounds.end);
        assert!(self.@file.contains(@span_data.lo));
        assert!(self.@file.contains(@span_data.hi));
        Some((
            &self.@file,
            @lo_line_number,
            @span_data.lo - @lo_line_bounds.start,
            @hi_line_number,
            @span_data.hi - @hi_line_bounds.start,
        ))
    }
    fn @file_for_position(&self, @pos: BytePos) -> Option<Arc<SourceFile>> {
        if !self.@source_map.files().is_empty() {
            let @file_idx = self.@source_map.lookup_source_file_idx(@pos);
            let @file = &self.@source_map.files()[@file_idx];
            if @file_contains(@file, @pos) {
                return Some(Arc::clone(@file));
            }
        }
        None
    }
}
#[inline]
fn @file_contains(@file: &SourceFile, @pos: BytePos) -> bool {
    @file.contains(@pos) && !@file.is_empty()
}
`);
  const names=new Set("assert unwrapOption Range Arc BytePos RelativeBytePos SourceFile SourceMap SpanData usize relative constructor prototype".split(" "));
  for(const [key,[k]] of Object.entries(a)){
    if(key==="lt"||(key==="new"&&k==="new"))continue;
    const n=typeName(k);
    need(!names.has(n),"shadowed cache binding "+n);
    names.add(n);
  }
  return {a};
}

export function spanCache(tokens:Row,get:()=>RecordIndex){
  if(!["RelativeBytePos","SpanData","lookup_source_file_idx","lookup_line","SourceMap"].every(k=>tokens.includes(k)))return;
  const {d,notes,emit}=visitorSource(tokens,parse);
  const path=spanCacheInputs(get(),d);
  return `import { assert, unwrapOption, type usize } from "@rc2ts/compat";
import { Arc, BytePos, RelativeBytePos, Range } from "@rc2ts/host";
import type { SourceFile, SourceMap, SpanData } from ${JSON.stringify(path)};

`+emit`${notes(0,"struct")}export class @name {
    private constructor(
        private readonly @source_map: SourceMap,
        private @file: Arc<SourceFile>,
${notes(8,"line_bounds",":")}        private @line_bounds: Range<BytePos>,
        private @line_number: usize,
    ) {}

    static @new(@source_map: SourceMap): @name {
        let @files = @source_map.files();
        let @first_file = Arc.clone(@files.at(0));
        return new @name(@source_map, @first_file, Range(BytePos.from_u32(0), BytePos.from_u32(0)), 0);
    }

    private @pos_to_line(@pos: BytePos) {
        let relative = this.@file.relative_position(@pos);
        let @line_index = unwrapOption(this.@file.lookup_line(relative));
        let @line_bounds = this.@file.line_bounds(@line_index);
        let @line_number = @line_index + 1;
        return { @line_bounds, @line_number };
    }

    private @update(@new_file: Arc<SourceFile> | null, @pos: BytePos) {
        if (@new_file !== null) this.@file = @new_file;
        ({ @line_bounds: this.@line_bounds, @line_number: this.@line_number } = this.@pos_to_line(@pos));
    }

    @byte_pos_to_line_and_col(@pos: BytePos): [Arc<SourceFile>, usize, RelativeBytePos] | null {
        if (this.@line_bounds.contains(@pos)) {
${notes(12,"else")}        } else {
${notes(12,"let","new_file")}            let @new_file = null;
            if (!@file_contains(this.@file, @pos)) {
                @new_file = this.@file_for_position(@pos);
                if (@new_file === null) return null;
            }
            this.@update(@new_file, @pos);
        }
        let @col = RelativeBytePos.from_u32(@pos - this.@line_bounds.start);
        return [Arc.clone(this.@file), this.@line_number, @col];
    }

    @span_data_to_lines_and_cols(@span_data: SpanData): [SourceFile, usize, BytePos, usize, BytePos] | null {
        let @lo_hit = this.@line_bounds.contains(@span_data.lo);
        let @hi_hit = this.@line_bounds.contains(@span_data.hi);
        if (@lo_hit && @hi_hit) {
${notes(12,"return","Some")}            return [
                this.@file,
                this.@line_number,
                @span_data.lo - this.@line_bounds.start,
                this.@line_number,
                @span_data.hi - this.@line_bounds.start,
            ];
        }
${notes(8,"let","new_file")}        let @new_file = null;
        if (!@file_contains(this.@file, @span_data.lo)) {
            @new_file = this.@file_for_position(@span_data.lo);
            if (@new_file === null) return null;
            if (!@file_contains(@new_file, @span_data.hi)) return null;
        } else {
            if (!@file_contains(this.@file, @span_data.hi)) return null;
        }
${notes(8,"if","!")}        if (!@lo_hit) {
${notes(12,"update","(","new_file")}            this.@update(@new_file, @span_data.lo);
        }
        let @lo_line_bounds = this.@line_bounds;
        let @lo_line_number = this.@line_number;
        let { @line_bounds: @hi_line_bounds, @line_number: @hi_line_number } = !this.@line_bounds.contains(@span_data.hi)
${notes(12,"pos_to_line","(","span_data")}            ? this.@pos_to_line(@span_data.hi)
${notes(12,"line_bounds",".","clone")}            : { @line_bounds: this.@line_bounds.clone(), @line_number: this.@line_number };
${notes(8,"assert","!")}        assert(@span_data.lo >= @lo_line_bounds.start);
        assert(@span_data.lo <= @lo_line_bounds.end);
        assert(@span_data.hi >= @hi_line_bounds.start);
        assert(@span_data.hi <= @hi_line_bounds.end);
        assert(this.@file.contains(@span_data.lo));
        assert(this.@file.contains(@span_data.hi));
        return [
            this.@file,
            @lo_line_number,
            @span_data.lo - @lo_line_bounds.start,
            @hi_line_number,
            @span_data.hi - @hi_line_bounds.start,
        ];
    }

    private @file_for_position(@pos: BytePos): Arc<SourceFile> | null {
        if (!this.@source_map.files().is_empty()) {
            let @file_idx = this.@source_map.lookup_source_file_idx(@pos);
            let @file = this.@source_map.files().at(@file_idx);
            if (@file_contains(@file, @pos)) {
                return Arc.clone(@file);
            }
        }
        return null;
    }
}

function @file_contains(@file: SourceFile, @pos: BytePos): boolean {
${notes(4,"file",".","contains")}    return @file.contains(@pos) && !@file.is_empty();
}
${notes(0)}`;
}

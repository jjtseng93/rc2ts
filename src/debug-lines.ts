import {read,print,type Captures} from "./choice-head";
import {sections,distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {lineInputs} from "./line-inputs";

// POSIX only. A path need not be valid UTF-8, even when used in a
// DWARF 5 string table. Preserve all source offsets as byte columns.
export function debugLines(t:Row,get:()=>RecordIndex){
    if(!["MachSrcLoc","LineString","walk_chain_collapsed","LineStringTable"].every(w=>t.includes(w)))return;
    const m=sections(t);
    read(m.imports,`use std::ffi::OsStr;
use std::path::{Component, Path};
use cranelift_codegen::MachSrcLoc;
use cranelift_codegen::binemit::CodeOffset;
use gimli::write::{FileId, FileInfo, LineProgram, LineString, LineStringTable};
use rustc_span::{
    FileName, Pos, RemapPathScopeComponents, SourceFile, SourceFileAndLine,
    SourceFileHashAlgorithm, hygiene,
};
use crate::debuginfo::FunctionDebugContext;
use crate::debuginfo::emit::address_for_func;
use crate::prelude::*;`);
    const ctx=get();
    const out=[...m.header];
    let i=0,c:Captures={};
    function item(rust:string,ts:string){
        const d=m.items[i++];
        need(d,"source location declaration");
        c=read(d.body,rust,c);
        out.push(...d.docs,...d.comments,print(c,ts));
    }
    item(`fn @split_path_dir_and_file(path: &Path) -> (&Path, &OsStr) {
    let mut iter = path.components();
    let file_name = match iter.next_back() {
        Some(Component::Normal(p)) => p,
        component => {
            panic!(
                "Path component {:?} of path {} is an invalid filename",
                component,
                path.display()
            );
        }
    };
    let parent = iter.as_path();
    (parent, file_name)
}`,`function @split_path_dir_and_file(path:Path):[Path,OsStr]{
    let iter=path.components();
    let component=iter.next_back();
    if(component?.kind!==Component.Normal){
        throw Error("Path component "+componentName(component)+" of path "+path.display()+" is an invalid filename");
    }
    let file_name=component.value;
    let parent=iter.as_path();
    return [parent,file_name];
}`);
    item(`fn @osstr_as_utf8_bytes(path: &OsStr) -> &[u8] {
    {
        use std::os::unix::ffi::OsStrExt;
        path.as_bytes()
    }
}`,`function @osstr_as_utf8_bytes(path:OsStr):Uint8Array{
    return path.as_bytes();
}`);
    item(`fn @make_file_info(source_file: &SourceFile, embed_source: bool) -> Option<FileInfo> {
    let @has_md5 = source_file.src_hash.kind == SourceFileHashAlgorithm::Md5;
    let @has_source = embed_source
        && (source_file.src.is_some() || source_file.external_src.read().get_source().is_some());
    if !@has_md5 && !@has_source {
        return None;
    }
    let mut info = FileInfo::default();
    if @has_md5 {
        info.md5.copy_from_slice(source_file.src_hash.hash_bytes());
    }
    if embed_source {
        if let Some(src) = &source_file.src {
            info.source = Some(LineString::String(src.as_bytes().to_vec()));
        } else if let Some(src) = source_file.external_src.read().get_source() {
            info.source = Some(LineString::String(src.as_bytes().to_vec()));
        }
    }
    Some(info)
}`,`function @make_file_info(source_file:SourceFile,embed_source:bool):Option<FileInfo>{
    let @has_md5=source_file.src_hash.kind==SourceFileHashAlgorithm.Md5;
    let @has_source=embed_source
        &&(source_file.src!=null||source_file.external_src.read().get_source()!=null);
    if(!@has_md5&&!@has_source){
        return None;
    }
    let info=FileInfo.default();
    if(@has_md5){
        copy_from_slice(info.md5,source_file.src_hash.hash_bytes());
    }
    if(embed_source){
        let src=source_file.src;
        if(src!=null){
            info.source=Some(LineString.String(src.as_bytes().slice()));
        }else if((src=source_file.external_src.read().get_source())!=null){
            info.source=Some(LineString.String(src.as_bytes().slice()));
        }
    }
    return Some(info);
}`);
    item(`impl DebugContext {
    pub(crate) fn @get_span_loc(
        &mut self,
        tcx: TyCtxt<'_>,
        @function_span: Span,
        span: Span,
    ) -> (FileId, u64, u64) {
        let span = hygiene::walk_chain_collapsed(span, @function_span);
        match tcx.sess.source_map().lookup_line(span.lo()) {
            Ok(SourceFileAndLine { sf: file, line }) => {
                let file_id = self.@add_source_file(tcx, &file);
                let @line_pos = file.lines()[line];
                let col = file.relative_position(span.lo()) - @line_pos;
                (file_id, u64::try_from(line).unwrap() + 1, u64::from(col.to_u32()) + 1)
            }
            Err(file) => (self.@add_source_file(tcx, &file), 0, 0),
        }
    }
    pub(crate) fn @add_source_file(&mut self, tcx: TyCtxt<'_>, source_file: &SourceFile) -> FileId {
        let @cache_key = (source_file.stable_id, source_file.src_hash);
        *self.created_files.entry(@cache_key).or_insert_with(|| {
            if self.embed_source && source_file.src.is_none() {
                tcx.sess.source_map().ensure_source_file_source_present(source_file);
            }
            let line_program: &mut LineProgram = &mut self.dwarf.unit.line_program;
            let line_strings: &mut LineStringTable = &mut self.dwarf.line_strings;
            match &source_file.name {
                FileName::Real(path) => {
                    let (dir_path, file_name) =
                        @split_path_dir_and_file(path.path(RemapPathScopeComponents::DEBUGINFO));
                    let dir_name = @osstr_as_utf8_bytes(dir_path.as_os_str());
                    let file_name = @osstr_as_utf8_bytes(file_name);
                    let dir_id = if !dir_name.is_empty() {
                        let dir_name =
                            LineString::new(dir_name, line_program.encoding(), line_strings);
                        line_program.add_directory(dir_name)
                    } else {
                        line_program.default_directory()
                    };
                    let file_name =
                        LineString::new(file_name, line_program.encoding(), line_strings);
                    let info = @make_file_info(source_file, self.embed_source);
                    let @has_md5 = source_file.src_hash.kind == SourceFileHashAlgorithm::Md5;
                    line_program.file_has_md5 &= @has_md5;
                    line_program.add_file(file_name, dir_id, info)
                }
                filename => {
                    let dir_id = line_program.default_directory();
                    let dummy_file_name = LineString::new(
                        filename.prefer_remapped_unconditionally().to_string().into_bytes(),
                        line_program.encoding(),
                        line_strings,
                    );
                    line_program.add_file(dummy_file_name, dir_id, None)
                }
            }
        })
    }
}`,`export function @get_span_loc(
    self:DebugContext,
    tcx:TyCtxt,
    @function_span:Span,
    span:Span,
):[FileId,u64,u64]{
    span=hygiene.walk_chain_collapsed(span,@function_span);
    let result=tcx.sess.source_map().lookup_line(span.lo());
    if("Ok"in result){
        let {sf:file,line}:SourceFileAndLine=result.Ok;
        let file_id=@add_source_file(self,tcx,file);
        let @line_pos=file.lines()[line];
        if(@line_pos===undefined)throw RangeError("line index");
        let col=file.relative_position(span.lo())-@line_pos;
        return [file_id,u64.try_from(line).unwrap()+1n,u64.from(col)+1n];
    }
    return [@add_source_file(self,tcx,result.Err),0n,0n];
}
export function @add_source_file(self:DebugContext,tcx:TyCtxt,source_file:SourceFile):FileId{
    let @cache_key=[source_file.stable_id,source_file.src_hash] as const;
    return self.created_files.entry(@cache_key).or_insert_with(()=>{
        if(self.embed_source&&source_file.src==null){
            tcx.sess.source_map().ensure_source_file_source_present(source_file);
        }
        let line_program:LineProgram=self.dwarf.unit.line_program;
        let line_strings:LineStringTable=self.dwarf.line_strings;
        let filename=source_file.name;
        if(filename.kind===FileName.Real){
            let path=filename.path;
            let [dir_path,file]=@split_path_dir_and_file(path.path(RemapPathScopeComponents.DEBUGINFO));
            let dir_name=@osstr_as_utf8_bytes(dir_path.as_os_str());
            let file_name=@osstr_as_utf8_bytes(file);
            let dir_id;
            if(dir_name.length){
                let name=LineString.new(dir_name,line_program.encoding(),line_strings);
                dir_id=line_program.add_directory(name);
            }else{
                dir_id=line_program.default_directory();
            }
            let name=LineString.new(file_name,line_program.encoding(),line_strings);
            let info=@make_file_info(source_file,self.embed_source);
            let @has_md5=source_file.src_hash.kind==SourceFileHashAlgorithm.Md5;
            line_program.file_has_md5=line_program.file_has_md5&&@has_md5;
            return line_program.add_file(name,dir_id,info);
        }else{
            let dir_id=line_program.default_directory();
            let dummy_file_name=LineString.new(
                filename.prefer_remapped_unconditionally().to_string().into_bytes(),
                line_program.encoding(),
                line_strings,
            );
            return line_program.add_file(dummy_file_name,dir_id,None);
        }
    });
}`);
    item(`impl FunctionDebugContext {
    pub(crate) fn @add_dbg_loc(&mut self, file_id: FileId, line: u64, column: u64) -> SourceLoc {
        let (index, _) = self.source_loc_set.insert_full((file_id, line, column));
        SourceLoc::new(u32::try_from(index).unwrap())
    }
    pub(super) fn @create_debug_lines(
        &mut self,
        debug_context: &mut DebugContext,
        func_id: FuncId,
        context: &Context,
    ) -> CodeOffset {
        let @create_row_for_span =
            |debug_context: &mut DebugContext, source_loc: (FileId, u64, u64)| {
                let (file_id, line, col) = source_loc;
                debug_context.dwarf.unit.line_program.row().file = file_id;
                debug_context.dwarf.unit.line_program.row().line = line;
                debug_context.dwarf.unit.line_program.row().column = col;
                debug_context.dwarf.unit.line_program.generate_row();
            };
        debug_context.dwarf.unit.line_program.begin_sequence(Some(address_for_func(func_id)));
        let mut @func_end = 0;
        let mcr = context.compiled_code().unwrap();
        for &MachSrcLoc { start, end, loc } in mcr.buffer.get_srclocs_sorted() {
            let loc = loc.as_abs();
            debug_context.dwarf.unit.line_program.row().address_offset = u64::from(start);
            if !loc.is_default() {
                let source_loc = self.source_loc_set[loc.bits() as usize];
                @create_row_for_span(debug_context, source_loc);
            } else {
                @create_row_for_span(debug_context, self.function_source_loc);
            }
            @func_end = end;
        }
        debug_context.dwarf.unit.line_program.end_sequence(u64::from(@func_end));
        let @func_end = mcr.buffer.total_size();
        assert_ne!(@func_end, 0);
        @func_end
    }
}`,`export function @add_dbg_loc(self:FunctionDebugContext,file_id:FileId,line:u64,column:u64):SourceLoc{
    let [index]=self.source_loc_set.insert_full([file_id,line,column]);
    return SourceLoc.new(u32.try_from(index).unwrap());
}
export function @create_debug_lines(
    self:FunctionDebugContext,
    debug_context:DebugContext,
    func_id:FuncId,
    context:Context,
):CodeOffset{
    let @create_row_for_span=
        (debug_context:DebugContext,source_loc:[FileId,u64,u64])=>{
            let [file_id,line,col]=source_loc;
            debug_context.dwarf.unit.line_program.row().file=file_id;
            debug_context.dwarf.unit.line_program.row().line=line;
            debug_context.dwarf.unit.line_program.row().column=col;
            debug_context.dwarf.unit.line_program.generate_row();
        };
    debug_context.dwarf.unit.line_program.begin_sequence(Some(address_for_func(func_id)));
    let @func_end=0;
    let mcr=context.compiled_code().unwrap();
    const locations:readonly MachSrcLoc[]=mcr.buffer.get_srclocs_sorted();
    for(let {start,end,loc} of locations){
        let location=loc.as_abs();
        debug_context.dwarf.unit.line_program.row().address_offset=u64.from(start);
        if(!location.is_default()){
            let source_loc=self.source_loc_set.get(location.bits());
            @create_row_for_span(debug_context,source_loc);
        }else{
            @create_row_for_span(debug_context,self.function_source_loc);
        }
        @func_end=end;
    }
    debug_context.dwarf.unit.line_program.end_sequence(u64.from(@func_end));
    @func_end=mcr.buffer.total_size();
    assert_ne(@func_end,0);
    return @func_end;
}`);
    need(m.items.length===i,"unexpected line item");
    distinct(["split_path_dir_and_file","osstr_as_utf8_bytes","make_file_info","get_span_loc",
        "add_source_file","add_dbg_loc","create_debug_lines"].map(k=>c[k][0]));
    const {api,hygiene,emit}=lineInputs(ctx);
    out.splice(m.header.length,0,`import {OsStr,Component,Path,componentName,copy_from_slice,MachSrcLoc,CodeOffset,FileId,FileInfo,LineProgram,LineString,LineStringTable,FileName,RemapPathScopeComponents,SourceFile,SourceFileAndLine,SourceFileHashAlgorithm,FunctionDebugContext,DebugContext,SourceLoc,Span,TyCtxt,FuncId,Context,u32,u64,Option,None,Some,bool,assert_ne} from "${api}";
import * as hygiene from "${hygiene}";
import {address_for_func} from "${emit}";`);
    return [...out,...m.footer].join("\n")+"\n";
}

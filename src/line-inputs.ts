import type {RecordIndex} from "./record-index";
import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import {need} from "./traversal-model";
import {source,requireCode} from "./jit-lanes";
import {collapsedLocations} from "./collapsed-locations";

export function lineInputs(ctx:RecordIndex){
    const s=ctx.scope,base="rustc_codegen_cranelift::debuginfo";
    const debug=definition(s,"DebugContext","struct",base);
    definition(s,"FunctionDebugContext","struct",base);
    signature(debug,"dwarf:DwarfUnit,");
    signature(debug,"created_files:FxHashMap<(StableSourceFileId,SourceFileHash),FileId>,");
    signature(debug,"embed_source:bool,");
    signature(debug,"function_source_loc:(FileId,u64,u64),source_loc_set:IndexSet<(FileId,u64,u64)>,");
    const functionOwner=definition(s,"address_for_func","fn",base+"::emit");
    const impl=ctx.load(functionOwner);
    need(impl?.includes("export function address_for_func("),"missing function address generation");
    ctx.link(functionOwner);
    const object=definition(functionOwner,"WriteDebugInfo","trait",base+"::object");
    const span=definition(s,"SourceFile","struct","rustc_span");
    const encoding=definition(s,"Span","struct","rustc_span::span_encoding");
    signature(encoding,"pub fn ctxt(self)->SyntaxContext");
    for(const [name,kind] of [["SourceFileAndLine","struct"],["FileName","enum"],["SourceFileHashAlgorithm","enum"],["Pos","trait"]]){
        definition(s,name,kind,span.id);
    }
    for(const code of [
        "pub fn lo(self)->BytePos","pub struct StableSourceFileId(Hash128);",
        "pub enum SourceFileHashAlgorithm{Md5,Sha1,Sha256,Blake3,}",
        "pub struct SourceFileHash{pub kind:SourceFileHashAlgorithm,value:[u8;32],}",
        "pub fn hash_bytes(&self)->&[u8]","pub src:Option<Arc<String>>,","pub src_hash:SourceFileHash,",
        "pub name:FileName,","pub external_src:FreezeLock<ExternalSource>,","pub stable_id:StableSourceFileId,",
        "pub fn lines(&self)->&[RelativeBytePos]","pub fn relative_position(&self,pos:BytePos)->RelativeBytePos",
        "pub fn get_source(&self)->Option<&str>","pub fn path(&self,scope:RemapPathScopeComponents)->&Path",
        "pub fn prefer_remapped_unconditionally(&self)->FileNameDisplay<'_>",
        "const DEBUGINFO=1<<3;","pub enum FileName{Real(RealFileName),CfgSpec(Hash64),Anon(Hash64),MacroExpansion(Hash64),ProcMacroSourceCode(Hash64),CliCrateAttr(Option<RealFileName>,Hash64),Custom(String),DocTest(RealFileName,isize),InlineAsm(Hash64),}",
    ])signature(span,code);
    const map=span.child("source_map");
    signature(map,"pub fn lookup_line(&self,pos:BytePos)->Result<SourceFileAndLine,Arc<SourceFile>>");
    signature(map,"pub fn ensure_source_file_source_present(&self,source_file:&SourceFile)->bool");
    const ty=definition(s,"TyCtxt","struct","rustc_middle::ty::context");
    signature(ty,"pub sess:&'tcx Session,");
    signature(ty.find(["Session"])?.owner,"pub fn source_map(&self)->&SourceMap");
    function dep(path:string,kind:string,pkg="gimli-0.33.0"){
        const parts=path.split("::"),d=s.find(parts);
        need(d&&d.name===parts.at(-1)&&d.kind===kind&&d.owner.registry===pkg,"line table input "+path);
        return source(d.owner);
    }
    dep("FuncId","struct","cranelift-module-0.138.0");
    const clif="cranelift-codegen-0.138.0";
    const loc=dep("SourceLoc","struct",clif);
    for(const code of ["pub struct SourceLoc(u32);","pub fn new(bits:u32)->Self{Self(bits)}",
        "pub fn bits(self)->u32{self.0}","fn default()->Self{Self(0x7fff_ffff)}",
        "const REL_BIT:u32=0x8000_0000;","pub fn is_abs(&self)->bool{self.0&Self::REL_BIT==0}",
        "pub fn as_abs(&self)->SourceLoc{assert!(self.is_abs());SourceLoc(self.0)}"])requireCode(loc,code);
    requireCode(dep("CodeOffset","type",clif),"pub type CodeOffset=u32;");
    const mach=dep("MachSrcLoc","struct",clif);
    requireCode(mach,"pub struct MachSrcLoc{pub start:CodeOffset,pub end:CodeOffset,pub loc:MaybeRelSourceLoc,}");
    requireCode(mach,"pub fn get_srclocs_sorted(&self)->&[MachSrcLoc]");
    requireCode(mach,"pub fn total_size(&self)->CodeOffset");
    requireCode(dep("Context","struct",clif),"pub fn compiled_code(&self)->Option<&CompiledCode>");
    const line=dep("LineProgram","struct");
    dep("FileInfo","struct");dep("LineString","enum");
    for(const code of [
        "pub struct FileInfo{pub timestamp:u64,pub size:u64,pub md5:[u8;16],pub source:Option<LineString>,}",
        "pub struct FileId(usize);","pub fn encoding(&self)->Encoding","pub fn default_directory(&self)->DirectoryId",
        "pub fn add_directory(&mut self,directory:LineString)->DirectoryId",
        "pub fn add_file(&mut self,file:LineString,directory:DirectoryId,info:Option<FileInfo>,)->FileId",
        "pub fn begin_sequence(&mut self,address:Option<Address>)","pub fn end_sequence(&mut self,address_offset:u64)",
        "pub fn row(&mut self)->&mut LineRow","pub fn generate_row(&mut self)",
        "if encoding.version<=4{LineString::String(val)}else{LineString::LineStringRef(line_strings.add(val))}",
    ])requireCode(line,code);
    const hygiene=collapsedLocations(ctx);
    ctx.provide(s,"api",`import type {FileId,LocationSet,FileCache,Text,LineStringTable,LineString,FileInfo,Option,u64,Path} from "@rc2ts/debug-line";
import type {Address} from "@rc2ts/gimli";
export {FuncId} from "${ctx.relative(object,"api")}";
export {OsStr,Component,Path,componentName,copy_from_slice,type MachSrcLoc,type CodeOffset,type FileId,FileInfo,LineString,type LineStringTable,SourceLoc,type Span,type Context,u32,u64,type Option,None,Some,type bool,assert_ne} from "@rc2ts/debug-line";
export enum FileName{Real,CfgSpec,Anon,MacroExpansion,ProcMacroSourceCode,CliCrateAttr,Custom,DocTest,InlineAsm}
export enum SourceFileHashAlgorithm{Md5,Sha1,Sha256,Blake3}
export const RemapPathScopeComponents={DEBUGINFO:1<<3};
type Name={kind:FileName.Real;path:{path(scope:number):Path}}|
    {kind:Exclude<FileName,FileName.Real>;prefer_remapped_unconditionally():{to_string():Text}};
export interface SourceFile{
    name:Name;
    stable_id:bigint;
    src:Option<Text>;
    src_hash:{kind:SourceFileHashAlgorithm;value:Uint8Array;hash_bytes():Uint8Array};
    external_src:{read():{get_source():Option<Text>}};
    lines():readonly number[];
    relative_position(pos:number):number;
}
export type SourceFileAndLine={sf:SourceFile;line:number};
export interface TyCtxt{
    sess:{source_map():{
        lookup_line(pos:number):{Ok:SourceFileAndLine}|{Err:SourceFile};
        ensure_source_file_source_present(file:SourceFile):boolean;
    }};
}
export interface LineProgram{
    file_has_md5:boolean;
    encoding():{version:number};
    add_directory(name:LineString):number;
    default_directory():number;
    add_file(name:LineString,directory:number,info:Option<FileInfo>):FileId;
    row():{file:FileId;line:u64;column:u64;address_offset:u64};
    begin_sequence(address:Address|null):void;
    end_sequence(offset:u64):void;
    generate_row():void;
}
export interface DebugContext{
    embed_source:boolean;
    created_files:FileCache;
    dwarf:{unit:{line_program:LineProgram};line_strings:LineStringTable};
}
export interface FunctionDebugContext{
    function_source_loc:[FileId,u64,u64];
    source_loc_set:LocationSet;
}
`);
    return {hygiene,api:ctx.relative(s,"api"),emit:ctx.relative(functionOwner)};
}

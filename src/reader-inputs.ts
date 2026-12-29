import {read} from "./choice-head";
import {includes} from "./clock-inputs";
import {wrapperEntry} from "./ffi-slices";
import {signature} from "./lint-handler";
import {find,same} from "./query-contract";
import type {RecordIndex} from "./record-index";
import {decl} from "./receiver-types";
import {need} from "./traversal-model";

export function readerInputs(ctx:RecordIndex,walk:string,checks:string[]){
    const s=ctx.scope;
    const builder=find(s,"ArArchiveBuilder"),owner=builder.owner;
    same(owner,"ArchiveBuilder",find(s,"ArchiveBuilder"));
    same(owner,"ArchiveBuilderBuilder",find(s,"ArchiveBuilderBuilder"));
    same(owner,"Session",find(s,"Session"));
    signature(owner,`pub trait ArchiveBuilderBuilder {
        fn new_archive_builder<'a>(&self,sess:&'a Session)->Box<dyn ArchiveBuilder+'a>;`);
    signature(owner,"impl<'a> ArchiveBuilder for ArArchiveBuilder<'a>{");
    signature(owner,`impl<'a> ArArchiveBuilder<'a>{
        pub fn new(sess:&'a Session,object_reader:&'static ObjectReader)->ArArchiveBuilder<'a>{
            ArArchiveBuilder{sess,object_reader,src_archives:vec![],entries:vec![]}
        }
    }`);
    const table=s.find(["ObjectReader"]),defaults=s.find(["DEFAULT_OBJECT_READER"]);
    need(table&&defaults&&table.owner===defaults.owner&&table.owner.registry?.startsWith("ar_archive_writer-"),"missing archive reader");
    same(owner,"ObjectReader",table);
    same(owner,"DEFAULT_OBJECT_READER",defaults);
    const pkg=table.owner.packageTokens?.();
    need(pkg&&includes(pkg,`pub type GetSymbolsFn=fn(buf:&[u8],f:&mut dyn FnMut(&[u8])->std::io::Result<()>)->std::io::Result<bool>;
        pub type Is64BitObjectFileFn=fn(buf:&[u8])->bool;
        pub type IsECObjectFileFn=fn(buf:&[u8])->bool;
        pub type IsAnyArm64CoffFn=fn(buf:&[u8])->bool;
        pub type GetXCoffMemberAlignmentFn=fn(buf:&[u8])->u32;
        pub struct ObjectReader{
            pub get_symbols:GetSymbolsFn,
            pub is_64_bit_object_file:Is64BitObjectFileFn,
            pub is_ec_object_file:IsECObjectFileFn,
            pub is_any_arm64_coff:IsAnyArm64CoffFn,
            pub get_xcoff_member_alignment:GetXCoffMemberAlignmentFn,
        }
        pub const DEFAULT_OBJECT_READER:ObjectReader=ObjectReader{`),"unexpected archive reader layout");
    const {b,item}=wrapperEntry(s,walk);
    const sig=read(item,`pub(crate) fn ${walk}(@ptr:*const u8,@len:usize,@state:*mut c_void,
        @fn:@callback,@err:@error,)->*mut c_void;`);
    read(decl(find(b.owner,sig.callback[0])).row,"pub(crate) type @callback=unsafe extern \"C\" fn(*mut c_void,*const c_char)->*mut c_void;",sig);
    read(decl(find(b.owner,sig.error[0])).row,"pub(crate) type @error=unsafe extern \"C\" fn(*const c_char)->*mut c_void;",sig);
    for(const [name,path] of Object.entries({CStr:"core::ffi::c_str::CStr",c_char:"core::ffi::primitives::c_char",c_void:"core::ffi::c_void"})){
        need(s.find([name])?.external===path,"unknown pointer "+name);
    }
    for(const check of checks){
        const value=wrapperEntry(s,check);
        read(value.item,`pub(crate) fn ${check}(@ptr:*const u8,@len:usize)->bool;`);
    }
    // Keep the Session and dyn ArchiveBuilder values provided by the SSA
    // backend opaque. The typed factory returns that exact dynamic value.
    ctx.provide(s,"api",`import type { ByteSlice, io } from "@rc2ts/ffi";
export { type c_char, type c_void, io, Box, Ok, Err, CStr, type FnMut, ByteSlice as Slice,
    eprintln, type u8, type bool, type $mut, type $const } from "@rc2ts/ffi";

type State = (symbol: ByteSlice) => io.Result<void>;
type Callback = (state: State, name: Uint8Array) => io.Error | null;
type ErrorCallback = (error: Uint8Array) => io.Error | null;
export interface llvm {
    ${walk}(ptr: Uint8Array, len: number, state: State, callback: Callback, error: ErrorCallback): io.Error | null;
${checks.map(name=>"    "+name+"(ptr: Uint8Array, len: number): boolean;").join("\n")}
}

export interface ObjectReader {
    get_symbols(buf: ByteSlice, f: State): io.Result<boolean>;
    is_64_bit_object_file(buf: ByteSlice): boolean;
    is_ec_object_file(buf: ByteSlice): boolean;
    is_any_arm64_coff(buf: ByteSlice): boolean;
    get_xcoff_member_alignment(buf: ByteSlice): number;
}
export type Default = Pick<ObjectReader, "get_xcoff_member_alignment">;
export interface ArArchiveBuilder<S,B> { "new"(sess: S, reader: ObjectReader): B; }
export interface ArchiveBuilderBuilder<S,B> { new_archive_builder(sess: S): B; }
`);
    return ctx.relative(s,"api");
}

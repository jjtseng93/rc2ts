// A non-null foreign owner and the extension trait implemented on the
// borrowed handle. Verify each C signature, including the pointer/length
// pairs and the metadata tag, before accepting the safe wrapper.
import type {RecordIndex} from "./record-index";
import type {Row} from "./item-syntax";
import {ensure} from "./body-inputs";
import {sections,distinct} from "./expansion-bridge";
import {find,same} from "./query-contract";
import {signature} from "./lint-handler";
import {type Capture,shape,requireShape} from "./record-repetitions";
import {memberName} from "./record-fields";
import {tsName} from "./rust";

const q=JSON.stringify;
function describe(input:Row){
  const p=sections(input);
  const a:Capture=Object.create(null);
  if(p.items.length!==5||!shape(p.imports,`use std::ptr; use libc::c_uint; use rustc_abi::Align;
    use crate::@ns::debuginfo::@handle;
    use crate::@ns::{self,Module,ToLlvmBool};`,a))return;
  const [owner,impl,drop,trait,identity]=p.items;
  requireShape(owner.body,`pub(crate) struct @owner<'@life>{ @field:ptr::NonNull<@handle<'@life>>, }`,a);
  requireShape(impl.body,`impl<'@life> @owner<'@life>{
    pub(crate) fn @init(@module:Module<'@life>)->Self{
      let @raw=unsafe{@ns::@create(@module)};
      let @raw=ptr::NonNull::new(@raw).unwrap();
      Self{@raw}
    }
    pub(crate) fn @read(&self)->&@handle<'@life>{unsafe{self.@field.as_ref()}}
  }`,a);
  ensure(a.field===a.raw,"owned handle field");
  requireShape(drop.body,`impl<'@life> Drop for @owner<'@life>{
    fn drop(&mut self){unsafe{@ns::@dispose(self.@field)};}
  }`,a);
  requireShape(trait.body,`pub(crate) trait @ext<'@life>{
    fn @view(&self)->&@handle<'@life>;
    fn @expr(&self,@ops:&[u64])->&'@life @ns::Metadata{
      let @local=self.@view();
      unsafe{@ns::@expression(@local,@ops.as_ptr(),@ops.len())}
    }
    fn @variable(&self,@scope:Option<&'@life @ns::Metadata>,@name:&str,@link:&str,
      @file:&'@life @ns::Metadata,@line:c_uint,@ty:&'@life @ns::Metadata,@locality:bool,
      @value:@ns::Value<'@life>,@decl:Option<&'@life @ns::Metadata>,@align:Option<Align>,)->&'@life @ns::Metadata{
      let @local=self.@view();
      let @bits=@align.map_or(0,|@align|@align.bits() as u32);
      let @empty=self.@expr(&[]);
      let @global=unsafe{@ns::@make(@local,@scope,@name.as_ptr(),@name.len(),@link.as_ptr(),@link.len(),
        @file,@line,@ty,@locality.to_llvm_bool(),@empty,@decl,@bits,)};
      unsafe{@ns::@set(@value,@ns::@tag,@global)};
      @global
    }
  }`,a);
  requireShape(identity.body,`impl<'@life> @ext<'@life> for &@handle<'@life>{
    fn @view(&self)->&@handle<'@life>{ self }
  }`,a);
  distinct([a.owner,a.handle,a.ext,a.ns,"ptr","c_uint","Align","Module","ToLlvmBool","Slice","Option","Symbol","u64","bool","str","u32"]);
  ensure(new Set([a.init,a.read,"constructor","prototype","name","length"]).size===6,"foreign owner methods");distinct([a.field,a.read]);
  distinct([a.ns,a.module,a.raw,"ptr",a.owner]);
  distinct([a.view,a.expr,a.variable,"constructor",a.ns]);
  distinct([a.expression,a.make,a.dispose,a.create,a.set,a.tag]);
  distinct([a.local,a.ops]);distinct([a.local,a.scope,a.name,a.link,a.file,a.line,a.ty,a.locality,a.value,
    a.decl,a.align,a.bits,a.empty,a.global,a.ns,"Slice","ToLlvmBool","u32"]);
  for(const k of [a.raw,a.local,a.life])ensure(tsName(k)===k,"foreign binding");
  return {p,a};
}

function dependencies(ctx:RecordIndex,a:Capture){
  const s=ctx.scope,h=s.find([a.handle]),module=find(s,"Module"),abi=find(s,"Align");
  const ffi=find(s,"ToLlvmBool").owner;
  const tag=s.find([a.ns,a.tag]),kinds=tag?.owner.parent?.();
  ensure(ffi.id==="rustc_codegen_llvm::llvm::ffi"&&h?.kind==="struct"&&h.owner.id===ffi.id+"::debuginfo"&&
    module.owner.id===ffi.id+"::branded"&&abi.owner.id==="rustc_abi"&&kinds&&
    kinds.id===ffi.parent?.()?.id+"::metadata_kind"&&tag?.kind==="const"&&tag.name===a.tag,"unrelated builder dependencies");
  ensure(s.prelude("Option")&&s.prelude("Drop")&&s.find(["ptr","NonNull"])?.external==="core::ptr::non_null::NonNull"&&
    s.find(["c_uint"])?.external==="core::ffi::primitives::c_uint","foreign pointer and C type");
  same(s,a.ns+"::debuginfo::"+a.handle,h);same(s,a.ns+"::Module",module);
  ensure(find(s,a.ns+"::Value").owner===module.owner&&find(s,a.ns+"::Metadata").owner===ffi,"foreign metadata");
  signature(ffi,`struct ${a.handle}<'ll>(InvariantOpaque<'ll>);`);
  signature(ffi,"type Metadata;");
  signature(abi.owner,"pub const fn bits(self)->u64{self.bytes()*8}");
  signature(ffi,"pub(crate) trait ToLlvmBool:Copy{fn to_llvm_bool(self)->llvm::Bool;}");
  signature(ffi,"fn to_llvm_bool(self)->llvm::Bool{llvm::Bool::from_bool(self)}");
  signature(ffi,"pub(crate) const fn from_bool(rust_bool:bool)->Self{if rust_bool{Self::TRUE}else{Self::FALSE}}");
  signature(ffi,"pub(crate) const TRUE:Self=Self{value:1};pub(crate) const FALSE:Self=Self{value:0};");
  const branded=ctx.load(module.owner);
  ensure(branded?.includes("export type Module<")&&branded.includes("export type Value<"),"missing branded handle definitions");
  ensure(ctx.load(kinds)?.includes(a.tag+" = FIXED_MD_KIND("),"missing metadata kind");
  function check(name:string,signature:string){
    const f=find(s,a.ns+"::"+name);
    ensure(f.name===name&&f.kind==="fn"&&f.owner===ffi&&f.foreignItem&&
      shape(f.foreignItem.header,'unsafe extern "C"'),"expected C declaration "+name);
    requireShape(f.foreignItem.item,"pub(crate) fn @name<'@ll>"+signature,{name,handle:a.handle});
  }
  check(a.create,"(@m:Module<'@ll>)->*mut @handle<'@ll>;");
  check(a.dispose,"(@ptr:ptr::NonNull<@handle<'@ll>>);");
  check(a.expression,"(@b:&@handle<'@ll>,@addr:*const u64,@n:size_t,)->&'@ll Metadata;");
  check(a.make,`(@b:&@handle<'@ll>,@scope:Option<&'@ll Metadata>,@namePtr:*const c_uchar,@nameLen:size_t,
    @linkPtr:*const c_uchar,@linkLen:size_t,@file:&'@ll Metadata,@line:c_uint,@ty:&'@ll Metadata,@flag:llvm::Bool,
    @expr:&'@ll Metadata,@decl:Option<&'@ll Metadata>,@align:u32,)->&'@ll Metadata;`);
  check(a.set,"(@val:Value<'@ll>,@id:MetadataKindId,@md:&'@ll Metadata,);");
  // Additional operations on the same opaque handle. Expose them as a
  // group only for backends with the corresponding foreign declarations.
  let scopes="";
  if(s.find([a.ns,"LLVMDIBuilderGetOrCreateArray"])&&s.find([a.ns,"LLVMDIBuilderCreateNameSpace"])){
    check("LLVMDIBuilderGetOrCreateArray","(@b:&@handle<'@ll>,@data:*const Option<&'@ll Metadata>,@n:size_t,)->&'@ll Metadata;");
    check("LLVMDIBuilderCreateNameSpace",`(@b:&@handle<'@ll>,@parent:Option<&'@ll Metadata>,@str:*const c_uchar,
      @len:size_t,@export:llvm::Bool,)->&'@ll Metadata;`);
    signature(ffi,"pub(crate) const FALSE:Bool=Bool::FALSE;");
    scopes=`    readonly FALSE: 0;
    LLVMDIBuilderGetOrCreateArray(builder: ${a.handle}<$ll>, data: readonly (${a.ns}.Metadata | null)[], count: number): ${a.ns}.Metadata;
    LLVMDIBuilderCreateNameSpace(
        builder: ${a.handle}<$ll>, parent: ${a.ns}.Metadata | null,
        name: Uint8Array, length: number, exportSymbols: 0 | 1,
    ): ${a.ns}.Metadata;
`;
  }
  return {scopes,branded:ctx.relative(module.owner),kinds:ctx.relative(kinds)};
}

function imports(ctx:RecordIndex,a:Capture){
  const {branded,kinds,scopes}=dependencies(ctx,a);
  const path=ctx.relative(ctx.scope);
  const ts=`import { Pointer } from "@rc2ts/c";
import type { u64 } from "@rc2ts/c";
import type { ${a.handle} } from ${q(path)};
import type { Module, Value as ValueHandle } from ${q(branded)};
import { ${a.tag} as kind, type MetadataKindId } from ${q(kinds)};

export type { Module };
export { Str as str, type bool, type u64 } from "@rc2ts/c";
export type { c_uint, Option } from "@rc2ts/compat";
export interface Align { bits(): u64 }
export function u32(value: bigint): number { return Number(BigInt.asUintN(32, value)); }
export const ToLlvmBool = { to_llvm_bool(value: boolean): 0 | 1 { return value ? 1 : 0; } };

export namespace ptr {
    const released = new WeakSet<object>();
    export type NonNull<T extends object> = Pointer<T>;
    export const NonNull = {
        new<T extends object>(ptr: T | null) {
            return { unwrap() {
                if (ptr === null) throw Error("null foreign handle");
                return new Pointer(live(ptr));
            } };
        }
    };
    export function live<T extends object>(ptr: T): T {
        if (released.has(ptr)) throw ReferenceError("resource already released");
        return ptr;
    }
    export function take<T extends object>(owner: NonNull<T>): T {
        const ptr = live(owner.take());
        released.add(ptr);
        return ptr;
    }
}
export class Slice<T extends bigint> {
    private readonly values: BigUint64Array;
    constructor(items: readonly T[]) { this.values = new BigUint64Array(items); }
    static empty(): Slice<u64> { return new Slice<u64>([]); }
    as_ptr(): BigUint64Array { return this.values; }
    len(): number { return this.values.length; }
}
export namespace ${a.ns} {
    export type Value<T> = ValueHandle<T>;
    export const ${a.tag} = kind;
    export abstract class Metadata {
        declare private readonly brand: "Metadata";
    }
}
export interface ${a.ns}<$ll> {
${scopes}    ${a.create}(module: Module<$ll>): ${a.handle}<$ll> | null;
    ${a.dispose}(builder: ${a.handle}<$ll>): void;
    ${a.expression}(builder: ${a.handle}<$ll>, addr: BigUint64Array, length: number): ${a.ns}.Metadata;
    ${a.make}(
        builder: ${a.handle}<$ll>, scope: ${a.ns}.Metadata | null,
        name: Uint8Array, nameLen: number, linkage: Uint8Array, linkLen: number,
        file: ${a.ns}.Metadata, line: number, ty: ${a.ns}.Metadata, local: 0 | 1,
        expr: ${a.ns}.Metadata, decl: ${a.ns}.Metadata | null, alignment: number,
    ): ${a.ns}.Metadata;
    ${a.set}(value: ValueHandle<$ll>, id: MetadataKindId, metadata: ${a.ns}.Metadata): void;
}
`;
  ctx.provide(ctx.scope,"ffi",ts);
  return ctx.relative(ctx.scope,"ffi");
}

function emit(ctx:RecordIndex,model:NonNullable<ReturnType<typeof describe>>){
  const {p,a}=model,link=imports(ctx,a);
  const [owner,impl,drop,trait,identity]=p.items;
  const notes=(lines:Row,prefix="")=>lines.map(x=>prefix+x+"\n").join("");
  const source=`${notes(owner.docs)}${notes(owner.comments)}export class @owner<$@life> {
    private constructor(private @field: ptr.NonNull<@handle<$@life>>) {}
${notes(impl.docs,"    ")}    static @init<$@life>(@module: Module<$@life>, @ns: @ns<$@life>) {
        let @field = @ns.@create(@module);
        let $@field = ptr.NonNull.new(@field).unwrap();
        return new @owner($@field);
    }
    @read(): @handle<$@life> {
${notes(impl.comments,"        ")}        return this.@field.as_ref();
    }
${notes([...drop.docs,...drop.comments],"    ")}    [Symbol.dispose]() {
        let @field = ptr.take(this.@field);
        @field.@ns.@dispose(@field);
    }
}

${notes(trait.docs)}export abstract class @ext<$@life> {
    constructor(readonly @ns: @ns<$@life>) {}
    abstract @view(): @handle<$@life>;
    @expr(@ops: Slice<u64>): @ns.Metadata {
        let $@local = this.@view();
        return this.@ns.@expression($@local, @ops.as_ptr(), @ops.len());
    }
    @variable(
        @scope: Option<@ns.Metadata>,
        @name: str,
        @link: str,
        @file: @ns.Metadata,
        @line: c_uint,
        @ty: @ns.Metadata,
        @locality: bool,
        @value: @ns.Value<$@life>,
        @decl: Option<@ns.Metadata>,
        @align: Option<Align>,
    ): @ns.Metadata {
        let $@local = this.@view();
        let @bits = @align === null ? 0 : u32(@align.bits());
${notes(trait.comments,"        ")}        let @empty = this.@expr(Slice.empty());
        let @global = this.@ns.@make(
            $@local,
            @scope,
            @name.as_ptr(),
            @name.len(),
            @link.as_ptr(),
            @link.len(),
            @file,
            @line,
            @ty,
            ToLlvmBool.to_llvm_bool(@locality),
            @empty,
            @decl,
            @bits,
        );
        this.@ns.@set(@value, @ns.@tag, @global);
        return @global;
    }
}

${notes(identity.docs)}export abstract class @handle<$@life> extends @ext<$@life> {
    @view(): @handle<$@life> {
        return ptr.live(this);
    }
${notes(identity.comments,"    ")}}
`;
  const code=source.split("\n").map(line=>line.trimStart().startsWith("//")?line:
    line.replace(/@(\w+)/g,(_,key)=>memberName(a[key]))).join("\n");
  return [...p.header,"import { ptr, c_uint, Align, "+a.ns+", Module, ToLlvmBool, u64, Option, bool, str, u32, Slice } from "+q(link)+";","",code,...p.footer].join("\n");
}

export function foreignBuilder(input:Row,get:()=>RecordIndex,strict=false){
  if(!input.includes("NonNull")||!input.includes("Drop")||!input.includes("ToLlvmBool"))return;
  try{
    const model=describe(input);
    if(model)return emit(get(),model);
  }catch(e){
    if(strict||!(e instanceof SyntaxError))throw e;
  }
}

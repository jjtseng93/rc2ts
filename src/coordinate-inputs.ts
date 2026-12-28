// Check the providers before projecting borrowed source spans, frozen
// line tables and repr(C) records of byte coordinates.
import {ensure} from "./body-inputs";
import {requireCode} from "./jit-lanes";
import {find,same} from "./query-contract";
import {decl} from "./receiver-types";
import {structure} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {checkSimilarity} from "./similarity";

export function coordinateInputs(ctx:RecordIndex,assertions:boolean){
  const s=ctx.scope;
  function local(path:string,kind="struct"){
    const b=find(s,path);
    ensure(b.kind===kind&&b.name===path.split("::").at(-1),"unexpected binding "+path);
    return b;
  }
  const sm=local("SourceMap"),file=local("SourceFile"),span=local("Span"),
    pos=local("Pos","trait"),byte=local("BytePos"),id=local("LocalFileId");
  const trace=s.find(["debug"]);
  ensure(trace?.name==="debug"&&trace.kind==="macro"&&trace.owner.registry?.startsWith("tracing-"),
    "unresolved tracing macro");
  same(file.owner,"Span",span);same(file.owner,"Pos",pos);same(file.owner,"BytePos",byte);
  same(sm.owner,"FileName",find(file.owner,"FileName"));
  ensure(["Option","Some","None"].every(k=>s.prelude(k))&&["u32","usize","bool"].every(k=>s.primitive(k)),
    "shadowed coordinate primitives");
  const lib=file.owner.source().tokens;
  for(const code of ["struct BytePos(pub u32);","struct RelativeBytePos(pub u32);",
    "fn to_usize(&self)->usize;","pub name:FileName,","pub lines:FreezeLock<SourceFileLines>,",
    "DocTest(RealFileName,isize),","pub fn lo(self)->BytePos{self.data().lo}",
    "pub fn hi(self)->BytePos{self.data().hi}",
    "pub fn is_empty(self)->bool{let span=self.data_untracked();span.hi==span.lo}",
    "pub fn relative_position(&self,pos:BytePos)->RelativeBytePos{RelativeBytePos::from_u32(pos.to_u32()-self.start_pos.to_u32())}",
    "pub fn lines(&self)->&[RelativeBytePos]{if let Some(SourceFileLines::Lines(lines))=self.lines.get(){return &lines[..];}"])
    requireCode(lib,code);
  const lookup="pub fn lookup_line(&self,pos:RelativeBytePos)->Option<usize>{self.lines().partition_point(|x|x<=&pos).checked_sub(1)}";
  requireCode(lib,lookup);
  const offset=`pub fn doctest_offset_line(&self,file:&FileName,orig:usize)->usize{
    match file{FileName::DocTest(_,offset)=>{if *offset<0{orig-(-(*offset))as usize}else{orig+*offset as usize}}_=>orig,}
  }`;
  requireCode(sm.owner.source().tokens,offset);
  const q=id.owner.quoted?.(["rustc_index","newtype_index"],["struct",id.name,"{","}"]);
  ensure(q,"unknown local file index");
  requireCode(q,"const fn as_u32(self)->u32{unsafe{std::mem::transmute(self.private_use_as_methods_instead)}}");
  const max=q[requireCode(q,"const MAX_AS_U32:u32=")];
  ensure(/^0x[\da-f_]+$/i.test(max)&&Number(max.replaceAll("_",""))<=0xffff_ffff,"invalid newtype limit");

  const line=`    public lookup_line(pos: RelativeBytePos): Option<usize> {
        return partition_point(this.lines(), x => x <= pos).checked_sub(1);
    }`;
  const doctest=`    public doctest_offset_line(file: FileName, orig: usize): usize {
        return match(file, function DocTest(_, offset) {
            if (offset < 0) {
                return usize(orig - ((-offset) as usize));
            } else {
                return usize(orig + (offset as usize));
            }
        }, () => orig);
    }`;
  checkSimilarity(file.owner.id,lookup,line);
  const adjusted=assertions?doctest:doctest.replace(/return usize\((orig .*)\);/g,"return $1;");
  checkSimilarity(sm.owner.id,offset,adjusted);
  const inputs=`import { checked_partition_point as partition_point, type u32, usize } from "@rc2ts/collections";
import { type Option, None } from "@rc2ts/host";
export { type Option, Some, None, debug } from "@rc2ts/host";
export { type u32, type usize, debug_assert } from "@rc2ts/collections";
export const debug_assertions = ${assertions};
export type BytePos = u32;
type RelativeBytePos = u32;
export const Pos = { to_usize(pos: RelativeBytePos): usize { return pos; } };
export interface Span {
    lo(): BytePos;
    hi(): BytePos;
    is_empty(): boolean;
}
export class LocalFileId {
    constructor(private readonly id: u32) {
        if (!Number.isInteger(id) || id < 0 || id > ${max}) throw RangeError("file index");
    }
    as_u32(): u32 { return this.id; }
}
export class FileName {
    constructor(readonly name: string, readonly offset?: number) {}
}
function match(file: FileName, doctest: (name: string, offset: number) => usize, original: () => usize) {
    return file.offset === undefined ? original() : doctest(file.name, file.offset);
}
interface FrozenFile {
    readonly name: string;
    readonly lines: { readonly Lines: readonly RelativeBytePos[] };
    relative_position(pos: BytePos): RelativeBytePos;
}
export class SourceFile {
    readonly name: FileName;
    private readonly starts: number[];
    constructor(private readonly file: FrozenFile, offset?: number) {
        this.starts = Array.from(file.lines.Lines);
        if (offset !== undefined && !Number.isSafeInteger(offset)) throw RangeError("invalid line offset");
        this.name = new FileName(file.name, offset);
    }
    relative_position(pos: BytePos): RelativeBytePos { return this.file.relative_position(pos); }
    lines(): readonly RelativeBytePos[] { return this.starts; }
${line}
}
export class SourceMap {
${adjusted}
}
`;
  const ffi=local("ffi::CoverageSpan"),d=decl(ffi),fields=structure(d);
  ensure(fields?.size&&d.attrs.some(a=>a.join("")==="repr(C)"),"expected repr(C) data");
  const names=Array.from(fields.values(),f=>{
    ensure(!f.initial&&f.vis==="crate"&&f.type.join("")==="u32","unsupported field "+f.name);
    return f.name;
  });
  const full=ctx.load(ffi.owner),body=full?.split("export class "+ffi.name+" {")[1]?.split("}")[0];
  ensure(body&&names.every(k=>body.includes("declare "+k+": u32;")),"missing translated "+ffi.name);
  return {ffi:names,provide(){
    ctx.provide(ctx.scope,"imports",inputs);
    return [ctx.relative(s,"imports"),ctx.relative(ffi.owner)];
  }};
}

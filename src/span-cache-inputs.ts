import {sameBinding} from "./input-shapes";
import {requireCode} from "./jit-lanes";
import {find,same} from "./query-contract";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import type {Directives} from "./use";

// Consumers may supply their own map. Check the real method signatures and
// describe only the borrowed source information observable by the cache.
export function spanCacheInputs(ctx:RecordIndex,d:Directives){
  const s=ctx.scope;
  const names=new Set(["Range","Arc","BytePos","RelativeBytePos","Pos","SourceFile","SourceMap","SpanData"]);
  for(const u of d.uses){
    const b=s.find(u.path);
    need(!u.vis&&!u.glob&&!u.extern&&u.local===u.path.at(-1)&&names.delete(u.local)&&
      b&&sameBinding(s.find([u.local]),b),"cache import "+u.local);
    if(u.local==="Range"||u.local==="Arc"){
      const path=u.local==="Range"?["std","ops","Range"]:["std","sync","Arc"];
      need(sameBinding(s.find(path),b)&&b.external,"standard cache type "+u.local);
    }
  }
  need(!names.size&&!d.modules.length&&["Some","None","Option","assert"].every(k=>s.prelude(k))&&
    s.primitive("usize")&&s.primitive("bool"),"shadowed cache prelude");
  const file=find(s,"SourceFile"),map=find(s,"SourceMap"),lib=file.owner;
  for(const id of ["BytePos","RelativeBytePos","Pos","SpanData"])same(lib,id,find(s,id));
  same(map.owner,"SourceFile",file);
  same(map.owner,"BytePos",find(s,"BytePos"));
  const t=lib.source().tokens;
  for(const signature of [
    "struct BytePos(pub u32);","struct RelativeBytePos(pub u32);","fn to_u32(&self)->u32;",
    "pub struct SpanData{pub lo:BytePos,pub hi:BytePos,",
    "pub fn relative_position(&self,pos:BytePos)->RelativeBytePos{",
    "pub fn lookup_line(&self,pos:RelativeBytePos)->Option<usize>{",
    "pub fn line_bounds(&self,line_index:usize)->Range<BytePos>{",
    "pub fn contains(&self,byte_pos:BytePos)->bool{","pub fn is_empty(&self)->bool{",
  ])requireCode(t,signature);
  const m=map.owner.source().tokens;
  requireCode(m,"pub fn files(&self)->MappedReadGuard<'_,monotonic::MonotonicVec<Arc<SourceFile>>>{");
  requireCode(m,"pub fn lookup_source_file_idx(&self,pos:BytePos)->usize{");
  return ctx.provide(s,"imports",`import type { usize } from "@rc2ts/compat";
import type { BytePos, RelativeBytePos, Arc, Range } from "@rc2ts/host";
export interface SpanData { readonly lo: BytePos; readonly hi: BytePos }
export interface SourceFile {
    relative_position(pos: BytePos): RelativeBytePos;
    lookup_line(pos: RelativeBytePos): usize | null;
    line_bounds(index: usize): Range<BytePos>;
    contains(pos: BytePos): boolean;
    is_empty(): boolean;
}
export interface SourceMap {
    files(): { is_empty(): boolean; at(i: usize): Arc<SourceFile> };
    lookup_source_file_idx(pos: BytePos): usize;
}
`);
}

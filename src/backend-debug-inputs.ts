import {gccBuilder,gccHandles} from "./gcc-builder";
import {find} from "./query-contract";
import {signature} from "./lint-handler";
import {source,requireCode} from "./jit-lanes";
import {need} from "./traversal-model";
import type {RecordScope} from "./record-index";

// These are externally owned handles. In particular None and a present
// gcc_jit_location with ptr=null must be distinguishable.
export function debugInputs(s:RecordScope,host:string,self:string){
  const {b,cx}=gccBuilder(s),{r,c,lib}=gccHandles(s);
  const span=find(s,"SourceFile").owner,session=find(cx,"Session").owner;
  signature(cx,"pub fn sess(&self)->&'tcx Session");
  signature(session,"pub fn source_map(&self)->&SourceMap");
  signature(span.child("source_map"),"pub fn lookup_line(&self,pos:BytePos)->Result<SourceFileAndLine,Arc<SourceFile>>");
  for(const item of [
    "pub struct SourceFileAndLine{pub sf:Arc<SourceFile>,pub line:usize,}",
    "pub fn lo(self)->BytePos", "pub fn lines(&self)->&[RelativeBytePos]",
    "pub fn relative_position(&self,pos:BytePos)->RelativeBytePos",
    "pub name:FileName,","pub enum FileName{Real(RealFileName),",
    "pub fn path(&self,scope:RemapPathScopeComponents)->&Path",
    "pub struct RemapPathScopeComponents:u8{const MACRO=1<<0;const DIAGNOSTICS=1<<1;const DEBUGINFO=1<<3;",
  ])signature(span,item);
  for(const [key,value] of Object.entries({Function:"Function<'gcc>",Value:"RValue<'gcc>",DILocation:"Location<'gcc>",DIScope:"()",DIVariable:"()"})){
    signature(b,"type "+key+"=<CodegenCx<'gcc,'tcx> as BackendTypes>::"+key+";");
    signature(cx,"type "+key+"="+value+";");
  }
  requireCode(source(r),"pub fn set_location(&self,loc:Location)");
  requireCode(source(c),"pub fn new_location<'a,S:AsRef<str>>(&'a self,filename:S,line:i32,col:i32,)->Location<'a>");
  requireCode(source(c),"pub fn set_debug_info(&self,value:bool)");
  requireCode(source(lib.child("location")),"pub fn null()->Self{Location{marker:std::marker::PhantomData,ptr:core::ptr::null_mut(),}}");
  need(s.find(["Location"])?.owner===lib.child("location"),"debug handle");
  return `import type {u32,Option} from "${host}";
import type {Arc,BytePos,RelativeBytePos} from "@rc2ts/host";
import type {CodegenCx} from "${self}";
declare const kind:unique symbol;
type Handle<T>={readonly [kind]:T};
export type Symbol=Handle<"Symbol">;
export type VariableKind=Handle<"VariableKind">;
export type Size=bigint;
export type Range<T>={readonly start:T;readonly end:T};
export type Instance<tcx>=Handle<["Instance",tcx]>;
export type Ty<tcx>=Handle<["Ty",tcx]>;
export type ExistentialTraitRef<tcx>=Handle<["ExistentialTraitRef",tcx]>;
export type FnAbi<tcx,T>=Handle<["FnAbi",tcx,T]>;
export type Function<gcc>=Handle<["Function",gcc]>;
export type DIScope=void;
export type DIVariable=void;
export type DILocation<gcc>=Location<gcc>;
export class Location<gcc>{
    constructor(readonly ptr:gcc|null){}
    static null<gcc>(){return new Location<gcc>(null);}
}
export interface RValue<gcc>{set_location(loc:Location<gcc>):void}
export interface Span{lo():BytePos}
export const RemapPathScopeComponents={DEBUGINFO:1<<3};
export namespace FileName{
    export class Other{constructor(readonly name:string){}}
    export abstract class Real{
        abstract path(scope:number):{to_string_lossy():string};
    }
}
export interface SourceFile{
    name:FileName.Real|FileName.Other;
    lines():readonly RelativeBytePos[];
    relative_position(pos:BytePos):RelativeBytePos;
}
export type SourceFileAndLine={sf:Arc<SourceFile>;line:number};
export type Lookup={ok:true;value:SourceFileAndLine}|{ok:false;error:Arc<SourceFile>};
interface Session{
    source_map():{lookup_line(pos:BytePos):Lookup};
    target:{is_like_msvc:boolean};
}
interface Context<gcc>{
    new_location(filename:string,line:number,col:number):Location<gcc>;
    set_debug_info(value:boolean):void;
}
export class CodegenInputs<gcc>{
    constructor(readonly context:Context<gcc>,readonly sess:()=>Session){}
}
export class BuilderInputs<gcc,tcx>{
    constructor(readonly cx:CodegenCx<gcc,tcx>,public location:Option<Location<gcc>>){}
}
`;
}

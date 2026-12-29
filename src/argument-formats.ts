// The caller supplies Display, Clone and path receivers. Edition and
// SmallCStr already have implementations in the translated crate tree.
import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {scalarTypes} from "./scalar-cursor";
import {need} from "./traversal-model";

export function argumentFormats(ctx:RecordIndex,declarations:string[]){
  const s=ctx.scope;
  const root=definition(s,"IntoDiagArg","trait","rustc_error_messages");
  definition(s,"DiagArgValue","enum",root.id);
  signature(root,"pub enum DiagArgValue{Str(Cow<'static,str>),Number(i32),StrListSepByAnd(Vec<Cow<'static,str>>),}");
  signature(root,"fn full_string(self)->DiagArgValue;");
  signature(root,`fn into_diag_arg(self,_path:&mut Option<std::path::PathBuf>)->DiagArgValue where Self:Sized,{self.full_string()}`);
  const symbols=definition(s,"rustc_span::Symbol","struct","rustc_span::symbol");
  definition(s,"rustc_span::Ident","struct",symbols.id);
  definition(s,"rustc_span::MacroRulesNormalizedIdent","struct",symbols.id);
  signature(symbols,"pub fn to_ident_string(self)->String");
  const edition=definition(s,"Edition","enum","rustc_span::edition");
  const small=definition(s,"rustc_data_structures::small_c_str::SmallCStr","struct","rustc_data_structures::small_c_str");
  const e=ctx.load(edition),p=ctx.load(small);
  need(e?.includes("export enum Edition")&&e.includes("export const Display: fmt.Display<Edition>")&&
    p?.includes("export class SmallCStr")&&p.includes("as_c_str(): ffi.CStr"),"display and byte string providers");
  for(const [key,path] of [["Backtrace","std::backtrace::Backtrace"],["Cow","alloc::borrow::Cow"],
      ["fmt","alloc::fmt"],["ParseIntError","core::num::error::ParseIntError"],["Path","std::path::Path"],
      ["PathBuf","std::path::PathBuf"],["ExitStatus","std::process::ExitStatus"],["std::ffi::CString","alloc::ffi::c_str::CString"],
      ["fmt::Display","core::fmt::Display"]])
    need(s.find(key.split("::"))?.external===path,"diagnostic input "+key);
  scalarTypes(s,["str","bool","char","i32"],["From","Clone","Box","Option","String","TryInto","Vec","format","Ok"]);
  return String.raw`import { type i8,type u8,type i16,type u16,i32,type u32,type i64,type u64,type i128,type u128,type isize,type usize, variant, type Variant, Cow, quoted } from "@rc2ts/host";
import type { ffi } from "@rc2ts/c";
import { Ok, type Option } from "@rc2ts/compat";
import { Edition, Display } from ${JSON.stringify(ctx.relative(edition))};
import type { SmallCStr } from ${JSON.stringify(ctx.relative(small))};
export {type i8,type u8,type i16,type u16,type i32,type u32,type i64,type u64,type i128,type u128,type isize,type usize,Cow,Edition,type Option};
export type DiagArgValue=Variant<{Str:[string],Number:[number],StrListSepByAnd:[string[]]}>;
export const DiagArgValue={
    Number(n:number):DiagArgValue{return variant("Number",n,null,null);},
    Str(s:string):DiagArgValue{return variant("Str",s,null,null);},
    StrListSepByAnd(values:string[]):DiagArgValue{return variant("StrListSepByAnd",values,null,null);}
};
export type bool=boolean;
export type char=string;
export type str=string;
export type String=string;
export type Vec<T>=readonly T[];
export type Box<T>=T;
export namespace fmt { export interface Display {to_string():string} }
export namespace std {
    export namespace io { export type Error=fmt.Display; }
    export namespace error { export type Error=fmt.Display; }
    export namespace num { export type NonZero<T>=fmt.Display & {get():T}; }
    export namespace path { export interface PathBuf{display():fmt.Display} }
}
export type ParseIntError=fmt.Display;
export type ExitStatus=fmt.Display;
export type Backtrace=fmt.Display;
export type Path=std.path.PathBuf;
export type PathBuf=std.path.PathBuf;
export namespace rustc_span {
    export type Ident=fmt.Display;
    export type MacroRulesNormalizedIdent=fmt.Display;
    export interface Symbol{to_ident_string():string;}
}
interface CloneArg {
    clone():{into_diag_arg(path:Option<PathBuf>):DiagArgValue;full_string():DiagArgValue};
}
export interface IntoDiagArg<T>{full_string(self:T):DiagArgValue}
class Methods {
    declare IntoDiagArg_for_ref:IntoDiagArg<CloneArg>&{into_diag_arg(self:CloneArg,path:Option<PathBuf>):DiagArgValue};
${declarations.join("\n")}
}
export const impl=new Methods();
export function full_string(s:string){return impl.IntoDiagArg_for_String(s);}
class EditionWriter {
    result="";
    write_str(s:string){this.result+=s;return Ok(undefined);}
}
export function to_string(value:fmt.Display|Edition){
    if(typeof value!=="number")return value.to_string();
    const writer=new EditionWriter();
    const status=Display.fmt(value,writer);
    if(!status.ok)throw status.error;
    return writer.result;
}
export const TryInto={i32:{try_into(value:bigint){
    const n=i32.try_from(value);
    return n.ok?{ok:true as const,value:Number(n.value)}:n;
}}};
export function format(pattern:string,c:char){
    if(!/^\{[A-Za-z_][A-Za-z0-9_]*:\?\}$/.test(pattern)||!c.isWellFormed()||Array.from(c).length!==1)
        throw RangeError("expected one Unicode scalar");
    const body=c==="'"?"\\'":c==='"'?c:quoted(c).slice(1,-1);
    return "'"+body+"'";
}
`;
}

// Verify Debug and Display on the actual imported types. Only the two
// validated newtype formats are expanded locally. The other Debug methods
// are supplied by the owners of the borrowed compiler values.
import {ensure} from "./body-inputs";
import {includes} from "./clock-inputs";
import {signature} from "./lint-handler";
import {find,same} from "./query-contract";
import {decl} from "./receiver-types";
import {stringToken} from "./record-code";
import type {RecordIndex,RecordScope} from "./record-index";
import type {Row} from "./item-syntax";
import {rustTokens} from "./rust";

function valuePrefix(s:RecordScope){
  const value=s.find(["Value"]),owner=value?.owner,entity=owner?.macro(["entity_impl"])?.owner;
  const ir=owner?.packageTokens?.(),macro=entity?.packageTokens?.();
  ensure(value?.kind==="struct"&&value.name==="Value"&&owner?.registry?.startsWith("cranelift-codegen-")&&
    entity?.registry?.startsWith("cranelift-entity-")&&ir&&macro,"missing linked IR entity");
  ensure(includes(ir,"pub struct Value(u32);")&&includes(macro,
    'impl $crate::__core::fmt::Display for $entity {fn fmt(&self,f:&mut $crate::__core::fmt::Formatter)->$crate::__core::fmt::Result {write!(f,concat!($display_prefix,"{}"),self.0)}}')&&
    includes(macro,'impl $crate::__core::fmt::Debug for $entity {fn fmt(&self,f:&mut $crate::__core::fmt::Formatter)->$crate::__core::fmt::Result {(self as &dyn $crate::__core::fmt::Display).fmt(f)}}'),
    "unverified entity formatting");
  const prefix=literal(ir,'entity_impl!(Value,');
  ensure(includes(ir,'entity_impl!(Value,'+JSON.stringify(prefix)+');'),"unsupported entity arguments");
  return prefix;
}
function literal(row:Row,head:string){
  const p=rustTokens(head);
  const i=row.findIndex((v,i)=>v===p[0]&&p.every((k,j)=>row[i+j]===k));
  const raw=row[i+p.length],text=raw&&stringToken(raw);
  ensure(i>=0&&typeof text==="string","missing literal after "+head);return text;
}
export function widthInput(ctx:RecordIndex){
  const s=ctx.scope,fx=find(s,"FunctionCx"),place=find(s,"CPlace"),layout=find(s,"TyAndLayout");
  const local=find(s,"Local"),pass=find(s,"PassMode"),ty=find(layout.owner,"Ty");
  ensure(s.find(["Cow"])?.external==="alloc::borrow::Cow"&&s.orderedIndex?.(["Local"])?.name==="Local","unresolved standard import or index");
  same(s,"mir::Local",local);
  const row=local.owner.source().tokens,i=row.findIndex((v,i)=>v==="Local"&&row[i-1]==="struct"&&row[i-2]==="pub");
  ensure(i>6&&row[i-3]==="]"&&row[i-5]==="="&&row[i-6]==="debug_format","missing index format");
  const text=stringToken(row[i-4]);
  ensure(text&&text.endsWith("{}")&&!/[{}]/.test(text.slice(0,-2)),"unsupported index format");
  const writer=find(fx.owner,"crate::pretty_clif::CommentWriter");
  same(writer.owner,"FunctionCx",fx);
  ensure(includes(decl(fx).row,"pub(crate) clif_comments:crate::pretty_clif::CommentWriter,"),"missing comment field");
  signature(writer.owner,"pub(crate) fn enabled(&self)->bool{self.enabled}");
  signature(writer.owner,"impl FunctionCx<'_,'_,'_>{pub(crate) fn add_global_comment<S:Into<String>>(&mut self,comment:S){self.clif_comments.add_global_comment(comment);}");
  same(place.owner,"TyAndLayout",layout);
  signature(place.owner,"impl<'tcx>CPlace<'tcx>{pub(crate) fn layout(&self)->TyAndLayout<'tcx>{self.layout}");
  signature(place.owner,"pub(crate) fn debug_comment(self)->(&'static str,String)");
  ensure(pass.kind==="enum"&&decl(pass).attrs.some(a=>a[0]==="derive"&&a.includes("Debug")),"missing mode Debug");
  const debug=ty.owner.child("structural_impls");
  ensure(debug,"unresolved Debug owner");same(debug,"Ty",ty);
  signature(debug,"impl<'tcx> fmt::Debug for Ty<'tcx>{fn fmt(&self,f:&mut fmt::Formatter<'_>)->fmt::Result");
  const abi=find(layout.owner,"rustc_abi::TyAndLayout"),data=find(abi.owner,"LayoutData"),intern=find(abi.owner,"Interned");
  same(s,"rustc_abi::LayoutData",data);
  signature(layout.owner,"pub type TyAndLayout<'tcx>=rustc_abi::TyAndLayout<'tcx,Ty<'tcx>>;");
  signature(abi.owner,"pub struct TyAndLayout<'a,Ty>{pub ty:Ty,pub layout:Layout<'a>,}");
  signature(abi.owner,"pub struct Layout<'a>(pub Interned<'a,LayoutData<FieldIdx,VariantIdx>>);");
  signature(intern.owner,"pub struct Interned<'a,T>(pub &'a T,pub private::PrivateZst);");
  ensure(includes(decl(data).row,"pub align:Align,pub size:Size,"),"missing dimensions");
  signature(data.owner,"pub fn bytes(self)->u64{self.raw}");
  signature(data.owner,"pub const fn bytes(self)->u64{1 << self.pow2}");
  return {local:text.slice(0,-2),value:valuePrefix(s),publish:()=>ctx.inputs(s,`interface WidthDebug { debug():string; }
export type Value=number;
export type Local=number;
export namespace mir {type Local=number}
export interface FunctionCx<L=unknown>{
    clif_comments:{enabled():boolean};
    add_global_comment(comment:string):void;
}
export interface PassMode extends WidthDebug {}
interface Size {bytes():bigint}
interface Align {bytes():bigint}
export interface TyAndLayout<L>{ty:WidthDebug;layout:{size:Size;align:Align}}
export interface CPlace<L>{
    layout():TyAndLayout<L>;
    debug_comment():[string,string];
}
`)};
}

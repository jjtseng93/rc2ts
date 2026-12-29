// Validate the nominal inputs of pattern visitors without translating a
// replacement for the HIR walk. A caller still supplies that traversal.
import {bind,print} from "./choice-head";
import {definition} from "./expansion-bridge";
import {signature,variantTags} from "./lint-handler";
import type {RecordIndex,RecordScope} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

// Use canonical objects. Rust allows matching the associated constants of
// this product by value. Each combination of fields has a single constructor constant.
function bindingModes(ast:RecordScope){
  const head="pub struct BindingMode(pub ByRef,pub Mutability);";
  signature(ast,head);
  signature(ast,"pub enum ByRef{Yes(Pinnedness,Mutability),No,}");
  const impl=ast.source().implementations.find(d=>bind(d.row,"impl BindingMode @@body"));
  need(impl,"binding mode constants");
  const constants:string[]=[],names=new Set<string>(),values=new Set<string>();
  const row=impl.row;
  let pos=row.indexOf("{")+1;
  while(row[pos]==="pub"&&row[pos+1]==="const"){
    const end=row.indexOf(";",pos)+1;
    need(end>pos,"constant initializer");
    const init=row.slice(pos,end);
    const a=bind(init,"pub const @name:Self=Self(ByRef::No,Mutability::@mut);")??
      bind(init,"pub const @name:Self=Self(ByRef::Yes(Pinnedness::@pin,Mutability::@ref),Mutability::@mut);");
    need(a&&[a.mut,a.ref].every(x=>!x||["Not","Mut"].includes(x[0]))&&
      (!a.pin||["Not","Pinned"].includes(a.pin[0])),"binding mode expression");
    const value=print(a,(a.pin?"ByRef.Yes(Pinnedness.@pin,Mutability.@ref)":"ByRef.No")+",Mutability.@mut");
    need(!names.has(a.name[0])&&!values.has(value),"duplicate binding mode");
    names.add(a.name[0]);
    values.add(value);
    constants.push(print(a,"    @name:new Self("+value+"),"));
    pos=end;
  }
  need(names.size===10&&names.has("REF")&&names.has("REF_MUT"),"incomplete binding modes");
  const ts=`class Self{
    declare private readonly mode:void;
    constructor(readonly by_ref:ByRef,readonly mutability:Mutability){}
}
export type BindingMode=Self
export const BindingMode={
${constants.join("\n")}
} as const`;
  checkSimilarity(ast.id+"::BindingMode",head+row.slice(0,pos).join(" ")+"}",ts);
  return ts;
}

export function patternInputs(ctx:RecordIndex){
  const s=ctx.scope,source=s.find(["Enumerate"]);
  need(source?.name==="Enumerate"&&source.kind==="struct"&&source.owner.id==="core::iter::adapters::enumerate","standard Enumerate");
  const h=definition(s,"hir::Pat","struct","rustc_hir::hir");
  for(const name of ["QPath","PatKind","hir::PatExprKind"])definition(s,name,"enum",h.id);
  definition(s,"hir::PatExpr","struct",h.id);
  definition(s,"hir::DotDotPos","struct",h.id);
  const ast=definition(s,"BindingMode","struct","rustc_ast::ast");
  definition(s,"hir::BindingMode","struct",ast.id);
  definition(s,"ByRef","enum",ast.id);
  const ir=definition(s,"hir::Mutability","enum","rustc_ast_ir");
  definition(ast,"Pinnedness","enum",ir.id);
  definition(ast,"Mutability","enum",ir.id);
  const ids=definition(s,"HirId","struct","rustc_hir_id");
  definition(s,"Span","struct","rustc_span::span_encoding");
  definition(s,"Ident","struct","rustc_span::symbol");
  signature(ids,"pub struct HirId{pub owner:OwnerId,pub local_id:ItemLocalId,}");
  signature(h,"pub struct Pat<'hir>{#[stable_hash(ignore)] pub hir_id:HirId,pub kind:PatKind<'hir>,pub span:Span,pub default_binding_modes:bool,}");
  signature(h,"pub struct DotDotPos(u32);");
  signature(h,"pub fn as_opt_usize(&self)->Option<usize>");
  signature(h,"pub fn walk(&self,mut it:impl FnMut(&Pat<'hir>)->bool)");
  signature(h,"pub fn walk_always(&self,mut it:impl FnMut(&Pat<'_>))");
  signature(h,"pub fn is_never_pattern(&self)->bool");
  signature(h,"Binding(BindingMode,HirId,Ident,Option<&'hir Pat<'hir>>),");
  signature(h,"Struct(QPath<'hir>,&'hir [PatField<'hir>],Option<Span>),");
  signature(h,"TupleStruct(QPath<'hir>,&'hir [Pat<'hir>],DotDotPos),");
  signature(h,"Or(&'hir [Pat<'hir>]),");
  signature(h,"Expr(&'hir PatExpr<'hir>),");
  signature(h,"pub struct PatExpr<'hir>{#[stable_hash(ignore)] pub hir_id:HirId,pub span:Span,pub kind:PatExprKind<'hir>,}");
  signature(h,"pub enum PatExprKind<'hir>{Lit{lit:Lit,negated:bool,},Path(QPath<'hir>),}");
  const input=ctx.provide(h,"pattern_inputs",`export {Enumerate,ExactSizeIterator,type IterSource as Iterator,IterOption as Option,iterNone as None,iterSome as Some} from "@rc2ts/collections";
import {type IterOption as Option,sliceIndex} from "@rc2ts/collections";
import type {Span} from "types/rustc_span";
export type {Span};
export type usize=number;
export const usize=sliceIndex;
export type FnMut<A,B,C=never,D=never>=[C] extends [never]?(a:A,b:B)=>void:(a:A,b:B,c:C,d:D)=>void;
export interface HirId{owner:{def_id:{local_def_index:number}};local_id:{index():number}}
export interface Ident{name:object}
export type QPath=object;
${variantTags(ir,"Mutability")}
${variantTags(ir,"Pinnedness")}
export const ByRef={
    No:null,
    Yes(pinned:Pinnedness,mutability:Mutability){return {pinned,mutability} as const},
};
type ByRef=null|ReturnType<typeof ByRef.Yes>;
${bindingModes(ast)}
${variantTags(h,"PatKind")}
${variantTags(h,"PatExprKind")}
type Pattern=
    |{tag:PatKind.Or;ps:readonly Pat[]}
    |{tag:PatKind.Binding;binding_mode:BindingMode;hir_id:HirId;ident:Ident;pat:Pat|null}
    |{tag:PatKind.Expr;expr:{hir_id:HirId;kind:{tag:PatExprKind.Path;qpath:QPath}|{tag:PatExprKind.Lit}}}
    |{tag:PatKind.Struct|PatKind.TupleStruct;qpath:QPath}
    |{tag:Exclude<PatKind,PatKind.Or|PatKind.Binding|PatKind.Expr|PatKind.Struct|PatKind.TupleStruct>};
// Bind distinct implementations of FnMut at the call sites. Both are
// passed to the same walk and receive the same node and pruning result.
type Callback=(p:Pat)=>boolean;
class Paths{constructor(readonly callback:Callback){}}
export type Predicate=Callback|Paths;
export function paths(callback:Callback){return new Paths(callback)}
export function visit(it:Predicate,p:Pat){
    return it instanceof Paths?it.callback(p):it(p);
}
export interface Pat{
    hir_id:HirId;
    span:Span;
    kind:Pattern;
    walk(it:Predicate):void;
    walk_always(it:(p:Pat)=>void):void;
    is_never_pattern():boolean;
}
export interface DotDotPos{as_opt_usize():Option<usize>}
`);
  ctx.provide(s,"api",`export * from "${input}";
export * as hir from "${input}";
`);
}

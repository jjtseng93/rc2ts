import {implementationItems} from "./associated-impl-syntax";
import {inside,read} from "./choice-head";
import {definition} from "./expansion-bridge";
import {attributeComment} from "./item-attributes";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {indent} from "./record-code";
import {typeName,variants} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {sliceMethods} from "./slice-methods";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

// Validate the actual Rust layout for repr(Rust) with one thin pointer
// and a nonempty small tag containing at most a byte of data. The JS
// object and its captured argument reference have no such size guarantee.
function sequenceLayout(ctx:RecordIndex,key:Map<string,string>,size:string){
  const s=ctx.scope;
  const mac=s.macro(["rustc_data_structures","static_assert_size"]);
  need(mac?.owner.id==="rustc_index"&&mac.name==="static_assert_size","size assertion");
  signature(mac.owner,"macro_rules! static_assert_size { ($ty:ty,$size:expr)=>{const _:[();$size]=[();::std::mem::size_of::<$ty>()];}; }");
  const g=definition(s,"ty::GenericArgs","struct","rustc_middle::ty::generic_args");
  signature(g,"pub struct GenericArgs<'tcx>(&'tcx GenericArgsUnsized<'tcx>);");
  signature(g,"pub type GenericArgsUnsized<'tcx>=List<GenericArg<'tcx>>;");
  const list=definition(g,"List","type","rustc_middle::ty::list");
  signature(list,"pub type List<T>=RawList<(),T>;");
  signature(list,"type ExternTy;");
  signature(list,"_extern_ty:ExternTy,}");
  for(const v of new Set(key.values())){
    if(!v)continue;
    const path=v.replace(".","::"),tag=path.split("::").at(-1)!;
    const src=definition(s,path,"enum",path.includes("::")?"rustc_middle::mir::syntax":"rustc_middle::ty::abstract_const");
    const e=src.source().items.get(tag);
    need(e&&!e.attrs.some(a=>a[0]==="repr"),"default enum layout");
    const rows=variants(e.row.slice(e.row.indexOf("{")+1,-1));
    need(rows.size<=256&&Array.from(rows.values()).every(x=>!x.tuple&&!x.fields),"unit discriminants");
  }
  need(key.size>1&&key.size<=256&&size==="16","tag and thin pointer size");
  need(!g.source().items.get("GenericArgs")?.attrs.some(a=>a[0]==="repr"),"default thin pointer layout");
  signature(g,"impl<'tcx> From<Ty<'tcx>> for GenericArg<'tcx>");
  signature(g,"impl<'tcx> From<ty::Const<'tcx>> for GenericArg<'tcx>");
  signature(g,"pub fn as_slice(&self)->&[GenericArg<'tcx>]");
  signature(g,"pub fn expect_ty(self)->Ty<'tcx>");
  signature(g,"pub fn expect_const(self)->ty::Const<'tcx>");
}

// A context borrows a single-use sequence. The tail adapter is consumed
// lazily inside collect, after the original fixed prefix has been evaluated.
function support(key:Map<string,string>,kind:string,mir:string,cast:string,matches:Set<string>){
  const keys=Array.from(key.keys());
  const constructors=Array.from(key,([k,v])=>v?
    `    ${k}(value: ${v}) { return {tag: "${k}" as const, value} },`:
    `    ${k}: {tag: "${k}" as const, value: undefined},`);
  const patterns=Array.from(matches,id=>{
    const n=Number(id.replace(/^\D+/,"")),test=id.startsWith("tail")?">=":"===";
    return `    ${id}<T, R>(items: readonly T[], arm: (xs: readonly T[]) => R, fallback: () => never) {
        return items.length ${test} ${n} ? arm(items) : fallback()
    },`;
  });
  return `import type * as mir from "${mir}"
import type {CastKind} from "${cast}"
export type Vec<T> = T[]
export type IntoIterator<T> = readonly T[]
export interface Ty<I> { readonly type_kind: "ty"; into(): ty.GenericArg<I> }
export interface Const<I> { readonly type_kind: "const"; into(): ty.GenericArg<I> }
export namespace ty {
    export interface GenericArg<I> {
        expect_ty(): Ty<I>
        expect_const(): Const<I>
    }
    export interface GenericArgs<I> { as_slice(): readonly GenericArg<I>[] }
}
export interface TyCtxt<I> {
    mk_args_from_iter<T extends ty.GenericArg<I>>(iter: {collect(): readonly T[]}): ty.GenericArgs<I>
}
export type Variant<T> = {[K in keyof T]: T[K] extends [infer V] ? {tag: K; value: V} : {tag: K; value: undefined}}[keyof T]
export const Tag = {${keys.map(k=>k+': "'+k+'"').join(", ")}} as const
export const ${kind} = {
${constructors.join("\n")}
}
export function assert_matches(test: boolean) { if (!test) throw Error("pattern mismatch") }
// Debug would re-enter the same rejected slice. Keep its raw input on
// the error's lifetime without formatting it or retaining it globally.
const payload = new WeakMap<Error, object>()
export function bug_input(error: Error) { return payload.get(error) }
export function bug(message: string, cause: object): never {
    const e = Error(message)
    payload.set(e, cause)
    throw e
}
export const match = {
${patterns.join("\n")}
}
export function into_iter<T>(xs: readonly T[]) {
    let used = false, rest: (() => readonly T[]) | null = null
    function collect() {
        if (used) throw Error("consumed iterator")
        used = true
        return rest ? xs.concat(rest()) : xs
    }
    return {collect, chain(tail: () => readonly T[]) { rest = tail; return {collect} }}
}
export function iter<T>(xs: readonly T[]) {
    return {map<U>(f: (v: T) => U) { return () => xs.map(v => f(v)) }}
}
`;
}

export function sliceRecords(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["static_assert_size","mk_args_from_iter","ExprConst","assert_matches"].every(k=>tokens.includes(k)))return;
  const plan=implementationItems(tokens,["enum","struct","impl","rustc_data_structures"]);
  need(plan&&plan.items.map(x=>x.kind).join()==="enum,struct,impl,impl,rustc_data_structures"&&
    resolve.cfg?.has("target_pointer_width=64"),"sized sequence record");
  const {notes,groups,items}=plan,ctx=resolve.recordIndex(),s=ctx.scope;
  const macros=["StableHash","TyDecodable","TyEncodable","TypeFoldable","TypeVisitable"];
  const uses=groups.flat(),paths=["std::assert_matches",...macros.map(x=>"rustc_macros::"+x),"rustc_span::bug",
    "super::Const","crate::mir","crate::ty::abstract_const::CastKind","crate::ty","crate::ty::Ty","crate::ty::TyCtxt"];
  need(uses.length===paths.length&&uses.every((u,i)=>!u.glob&&u.local===u.path.at(-1)&&u.path.join("::")===paths[i]),"sequence imports");
  const specs=uses.slice(1,6).map(u=>{
    const dep=resolve.deriveType?.(u),b=s.find(u.path);
    need(b?.kind==="macro"&&b.owner.id===u.path[0]&&dep&&dep.name===u.local&&!dep.attribute&&resolve.isDerive?.(u.local,[]),"derive source "+u.local);
    return dep.spec;
  });
  need(new Set(specs).size===1&&s.find(["assert_matches"])?.external==="core::macros::assert_matches"&&
    s.macro(["bug"])?.owner.id==="rustc_span::macros"&&["IntoIterator","Vec"].every(k=>s.prelude(k)),"macro inputs");
  signature(s.macro(["bug"])!.owner,"$crate::macros::bug_impl(None,std::format_args!($($arg)+),Location::caller())");
  definition(s,"Ty","struct","rustc_middle::ty");
  definition(s,"Const","type","rustc_middle::ty::consts");
  definition(s,"ty::GenericArg","struct","rustc_middle::ty::generic_args");
  const cx=definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  signature(cx,"pub fn mk_args_from_iter<I,T>(self,iter:I)->T::Output where I:Iterator<Item=T>,T:CollectAndApply<GenericArg<'tcx>,ty::GenericArgs<'tcx>>,");
  const trait=definition(s,"rustc_type_ir::inherent::ExprConst","trait","rustc_type_ir::inherent");
  signature(trait,"pub trait ExprConst<I:Interner<ExprConst=Self>>:Copy+Debug+Hash+Eq+Relate<I>{fn args(self)->I::GenericArgs;}");
  const [e,r,t,i,z]=items.map(x=>x.d);
  for(const d of [e,r]){
    need(d.vis==="pub"&&d.attrs.length===2&&shape(d.attrs[0],"derive(Copy,Clone,Eq,PartialEq,Hash"+(d===e?",Debug":"")+")")&&
      shape(d.attrs[1],"derive(StableHash,TyEncodable,TyDecodable,TypeVisitable,TypeFoldable)"),"copyable argument record");
  }
  const sig=read(e.row.slice(e.start-1),"pub enum @kind@@body");
  const kind=typeName(sig.kind[0]),key=new Map<string,string>();
  for(const [id,v] of variants(inside(sig.body))){
    const value=v.tuple?.[0]?.join("")??"";
    need(!v.fields&&(!v.tuple||v.tuple.length===1&&["mir::BinOp","mir::UnOp","CastKind"].includes(value)),"unit or operation");
    key.set(typeName(id),value.replace("::","."));
  }
  const record=read(r.row.slice(r.start-1),"pub struct @name<'tcx>{pub kind:"+kind+",args:ty::GenericArgs<'tcx>,}");
  const name=typeName(record.name[0]);
  const bindings=[name,kind,"CastKind","Ty","Const","TyCtxt","Variant","Tag","Vec","ty","mir","IntoIterator","iter","into_iter","impl","match","bug","assert_matches",...macros,"constructors"];
  need(new Set(bindings).size===bindings.length,"unique bindings");
  read(t.row,"impl<'tcx> rustc_type_ir::inherent::ExprConst<TyCtxt<'tcx>> for "+name+"<'tcx>{fn args(self)->ty::GenericArgs<'tcx>{self.args}}");
  const body=read(i.row,"impl<'tcx>"+name+"<'tcx>@@body").body;
  const size=read(z.row.slice(z.start),"rustc_data_structures::static_assert_size!("+name+"<'_>,@@bytes);");
  need(z.attrs.length===1&&shape(z.attrs[0],'cfg(target_pointer_width="64")'),"pointer width guard");
  sequenceLayout(ctx,key,size.bytes[0]);
  const {methods,matches}=sliceMethods(body,name,kind,key);
  const cast=definition(s,"CastKind","enum","rustc_middle::ty::abstract_const");
  need(ctx.load(cast)?.includes("export enum CastKind {"),"cast discriminants");
  ctx.link(cast);
  const mir=ctx.typeImport(s,["mir","BinOp"],true);
  need(ctx.typeImport(s,["mir","UnOp"],true)===mir,"shared operation scope");
  const path=ctx.relative(cast),api=ctx.relative(s,"api");
  ctx.provide(s,"api",support(key,kind,mir,path,matches));
  const attr=(j:number)=>[...notes(items[j].at+1),...items[j].d.attrs.map(a=>attributeComment(["#","[",...a,"]"]))];
  return [
    `import {assert_matches, bug, Variant, Vec, Const, ty, Ty, TyCtxt, ${kind} as constructors, Tag, match, iter, into_iter, IntoIterator} from "${api}"`,
    `import type {${macros.join(", ")}} from "${specs[0]}"`,
    `import type * as mir from "${mir}"`,
    `import {CastKind} from "${path}"`,
    ...attr(0),
    `export type ${kind} = Variant<{`,
    ...Array.from(key,([k,v])=>`    ${k}: [${v}],`),
    `}>
export const ${kind} = constructors`,
    ...attr(1),
    `export interface ${name}<$tcx> { kind: ${kind}; args(): ty.GenericArgs<$tcx> }`,
    ...notes(items[2].at+1),
    `function ${name}<$tcx>(kind: ${kind}, args: ty.GenericArgs<$tcx>): ${name}<$tcx> {
    return {kind, args() { return args }}
}`,
    ...notes(items[3].at+1),
    `export function impl<$tcx>() {
    type Self = ${name}<$tcx>
    return {
${indent(methods)}
    }
}`,
    ...notes(Infinity),""
  ].join("\n");
}

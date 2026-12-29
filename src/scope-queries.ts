import {rustTokens} from "./rust";
import {entries,find,inputMethod,same} from "./query-contract";
import {binding} from "./flow-bindings";
import {inlineSpans} from "./inline-spans";
import {quotedIndices} from "./quoted-indices";
import {signature} from "./lint-handler";
import {need} from "./traversal-model";
import type {RecordIndex} from "./record-index";

export function scopeInputs(ctx:RecordIndex,call:string[]){
  const s=ctx.scope;
  const indices=quotedIndices(ctx,["rustc_index","newtype_index"],[call],true);

  const hir=binding(s,"HirId","struct").owner;
  const node=binding(s,"Node","enum").owner;
  const tcx=binding(s,"TyCtxt","struct").owner,lib=tcx.parent?.()?.parent?.(),map=lib?.child("hir")?.child("map");
  const span=binding(s,"Span","struct").owner;
  const block=entries(binding(s,"Node","enum"));
  need(hir.id==="rustc_hir_id"&&node.id==="rustc_hir::hir"&&span.id==="rustc_span::span_encoding"&&
    map?.id==="rustc_middle::hir::map"&&block.get("Block")?.tuple?.[0].join("")==="&'hirBlock<'hir>","HIR scope bindings");
  signature(hir,"pub struct HirId { pub owner:OwnerId, pub local_id:ItemLocalId, }");
  signature(hir,"#[stable_hash]#[encodable]#[orderable]pub struct ItemLocalId{}");
  const local=hir.quoted?.(["rustc_index","newtype_index"],rustTokens("#[stable_hash]#[encodable]#[orderable]pub struct ItemLocalId{}"));
  const fmt=rustTokens('write!(fmt,"{}",self.as_u32())');
  need(local?.some((t,i)=>t==="write"&&fmt.every((w,j)=>w===local[i+j])),"default local index debug");
  signature(node,"pub struct Block<'hir> {pub stmts:&'hir[Stmt<'hir>],");
  signature(node,"pub struct Stmt<'hir>{#[stable_hash(ignore)]pub hir_id:HirId,pub kind:StmtKind<'hir>,pub span:Span,}");
  signature(span,"pub const DUMMY_SP:Span=InlineCtxt::try_new_span(0,0,0).unwrap();");
  same(s,"DUMMY_SP",find(span,"DUMMY_SP"));
  same(s,"hir::ItemLocalId",find(hir,"ItemLocalId"));
  need(find(s,"ItemLocalMap").owner===hir&&find(s,"UnordMap").owner.id==="rustc_data_structures::unord"&&
    find(s,"FxIndexMap").owner.id==="rustc_data_structures::fx","scope map types");
  const bug=binding(s,"span_bug","macro");
  same(s,"rustc_span::span_bug",bug);
  signature(bug.owner,`pub macro span_bug($span:expr,$($arg:tt)+){
    $crate::macros::bug_impl(Some($span),std::format_args!($($arg)+),Location::caller())
  }`);
  const size=s.macro(["rustc_data_structures","static_assert_size"]);
  need(s.macro(["span_bug"])?.owner===bug.owner&&s.macro(["debug"])?.owner.id==="tracing::macros"&&
    size?.owner.id==="rustc_index","scope macros");
  signature(size.owner,"macro_rules! static_assert_size {($ty:ty,$size:expr)=>{const _:[();$size]=[();::std::mem::size_of::<$ty>()];};}");
  // The checked index niche layout reserves more than seven values above
  // MAX. Preserve the Rust size assertion, independently of JS object size.
  need(Number(indices.parts[0].max.replaceAll("_",""))===0xffff_ff00,"u32 index niches");
  same(map,"TyCtxt",binding(s,"TyCtxt","struct"));
  inputMethod(ctx,map,"impl<'tcx> TyCtxt<'tcx>","fn hir_node(self,id:HirId)->Node<'tcx>");
  inputMethod(ctx,map,"impl<'tcx> TyCtxt<'tcx>","fn hir_span(self,hir_id:HirId)->Span");
  const tls=find(s,"ty::tls::with").owner;
  need(tls.id==="rustc_middle::ty::context::tls"&&ctx.load(tls)?.includes("with<F, R>"),"translated implicit context");
  const code=inlineSpans(ctx,span.parent?.()!);
  const others=[...block.keys()].filter(k=>k!=="Block").map(k=>JSON.stringify(k)).join("|");
  ctx.provide(s,"api",`import type {Scope} from "${ctx.relative(s)}"
import {tls} from "${ctx.relative(tls)}"
import {TyCtxt as Base,type GlobalCtxt} from "${ctx.relative(tls,"inputs")}"
import {Span} from "${code}"
import {type fmt} from "@rc2ts/compat"
import {type HirId} from "@rc2ts/collections"
import {ItemLocalId} from "@rc2ts/host"
export {type fmt,type Variant,Option,None,Some,assert,type bool} from "@rc2ts/compat"
export {type HirId,type Span}
export {debug} from "@rc2ts/host"
export namespace hir { export type ItemLocalId = import("@rc2ts/host").ItemLocalId }
export const DUMMY_SP=Span.with_root_ctxt(0,0)
export const Node={Block:"Block"} as const
export class Statements {
    constructor(private readonly stmts:readonly {span:Span}[]){}
    get(i:number){
        const v=this.stmts.at(i)
        if(!v)throw RangeError("statement index")
        return v
    }
}
type Node={tag:"Block",value:{stmts:Statements}}|{tag:${others}}
export interface Queries{
    hir_span(hir_id:HirId):Span
    hir_node(id:HirId):Node
}
export class TyCtxt extends Base<unknown>{
    constructor(gcx:GlobalCtxt<unknown>,private readonly queries:Queries){super(gcx)}
    hir_node(id:HirId){return this.queries.hir_node(id)}
    hir_span(hir_id:HirId){return this.queries.hir_span(hir_id)}
}
function context(cx:Base<unknown>){
    if(!(cx instanceof TyCtxt))throw TypeError("expected HIR query context")
    return cx
}
export const ty={tls,context}
export function span_bug(span:Span,message:string):never{throw TypeError(message+" at byte "+span.lo()+".."+span.hi()+" (#"+span.context+")")}
export function write(fmt:fmt.Formatter,text:string,id:ItemLocalId,index?:number){
    return fmt.write_str(text.replace("{:?}",String(id.index())).replace("{}",String(index)).replace("{{","{").replace("}}","}"))
}
function key(s:Scope|ItemLocalId){return s instanceof ItemLocalId?s.index():s.local_id.index()+"/"+s.data}
export function eq(a:Scope|ItemLocalId,b:Scope|ItemLocalId){
    return String(key(a))===String(key(b))
}
export class FxIndexMap<K extends Scope|ItemLocalId,V>{
    private values=new Map<string|number,V>()
    get(k:K){return this.values.get(key(k))}
    insert(k:K,v:V){const prev=this.get(k);this.values.set(key(k),v);return prev??null}
}
export class UnordMap<K extends ItemLocalId,V>{
    private values=new Map<number,V>()
    get(k:K){return this.values.get(k.index())}
    insert(k:K,v:V){const prev=this.get(k);this.values.set(k.index(),v);return prev??null}
}
export const ItemLocalMap:{new<V>():UnordMap<ItemLocalId,V>}=UnordMap
import {FirstStatementIndex} from "${indices.path}"
// The existing THIR bridge uses 0 for Node and index+1 for Remainder.
// The six remaining unit values occupy reserved high u32 positions.
export function remainder(data:number){
    if(!Number.isInteger(data)||data<0||data>0xffffffff)throw RangeError("ScopeData")
    return data===0||data>=0xfffffffa?null:FirstStatementIndex.from_u32(data-1)
}
`);
  return {api:ctx.relative(s,"api"),indices:indices.path};
}

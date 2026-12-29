import {idMap} from "./default-maps";
import {definition} from "./expansion-bridge";
import {attributePatterns} from "./lint-find";
import {signature} from "./lint-handler";
import {find} from "./query-contract";
import {variants} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {rustTokens} from "./rust";
import {need} from "./traversal-model";
import type {Directives,ResolveUse} from "./use";

// Canonical primitive keys keep IndexMap's ordering and value equality.
// Encode the actual constructor tag and, for nominal keys, both ID words.
function keyType(ctx:RecordIndex){
  const owner=definition(ctx.scope,"SimplifiedType","type","rustc_middle::ty::fast_reject");
  signature(owner,"pub type SimplifiedType=rustc_type_ir::fast_reject::SimplifiedType<DefId>;");
  const source=definition(owner,"rustc_type_ir::fast_reject::SimplifiedType","enum","rustc_type_ir::fast_reject");
  const item=source.source().items.get("SimplifiedType")!;
  const open=item.row.indexOf("{",item.start);
  return [...variants(item.row.slice(open+1,-1))].map(([tag,variant])=>{
    need(!variant.fields,"simplified tuple");
    if(!variant.tuple)return JSON.stringify(tag);
    const t=variant.tuple[0]?.join("");
    need(variant.tuple.length===1&&["ty::IntTy","ty::UintTy","ty::FloatTy","Mutability","DefId","usize"].includes(t),"unsupported simplified key");
    return "\`"+tag+":"+(t==="DefId"?"\${number}:":"")+"\${number}\`";
  }).join("|");
}

export function parentInputs(ctx:RecordIndex,resolve:ResolveUse,d:Directives,graph:string){
  const s=ctx.scope;
  const macros=["StableHash","TyDecodable","TyEncodable"];
  const names=new Set(["rustc_attr_ir::find_attr","rustc_data_structures::fx::FxIndexMap","rustc_errors::ErrorGuaranteed",
    "rustc_hir::def_id::DefId","rustc_hir::def_id::DefIdMap",...macros.map(n=>"rustc_macros::"+n),
    "crate::diagnostics::StrictCoherenceNeedsNegativeCoherence","crate::ty::fast_reject::SimplifiedType",
    "crate::ty","crate::ty::TyCtxt","crate::ty::TypeVisitableExt"]);
  const specs=new Set<string>();
  for(const u of d.uses){
    need(!u.glob&&!u.extern&&!u.vis&&u.local===u.path.at(-1)&&names.delete(u.path.join("::")),"parent imports "+u.path.join("::"));
    if(macros.includes(u.local)){
      const dep=resolve.deriveType?.(u);
      need(s.find(u.path)?.owner.id==="rustc_macros"&&dep?.name===u.local&&!dep.attribute&&resolve.isDerive?.(u.local,[]),"derive "+u.local);
      specs.add(dep.spec);
    }
  }
  need(!names.size&&!d.modules.length&&specs.size===1&&s.primitive("bool")&&["Option","Result","Some","None","Ok","Err","Iterator","Vec","Default","matches","panic"].every(k=>s.prelude(k)),"parent record dependencies");
  const [spec]=specs;
  const ids=definition(s,"DefId","struct","rustc_span::def_id");
  idMap(ids,"DefId","DefIdMap");
  const def=ids.source().items.get("DefId")!;
  need(def.attrs.some(r=>r[0]==="derive"&&r.includes("Copy")&&r.includes("Clone")),"copyable identity");
  signature(ids,"pub struct DefId{pub index:DefIndex,pub krate:CrateNum,}");
  signature(ids,"pub fn is_local(self)->bool{self.krate==LOCAL_CRATE}");
  signature(ids,"impl fmt::Debug for DefId{fn fmt(&self,f:&mut fmt::Formatter<'_>)->fmt::Result{(*DEF_ID_DEBUG)(*self,f)}}");
  signature(definition(s,"FxIndexMap","type","rustc_data_structures::fx"),"pub type FxIndexMap<K,V>=indexmap::IndexMap<K,V,FxBuildHasher>;");
  const diag=definition(s,"StrictCoherenceNeedsNegativeCoherence","struct","rustc_middle::diagnostics");
  need(ctx.load(diag)?.includes("export interface StrictCoherenceNeedsNegativeCoherence "),"coherence diagnostic");
  const binding=definition(s,"TyCtxt","struct","rustc_middle::ty::context"),ty=binding.parent?.();
  need(ty,"type context parent");
  const queries=ty.parent!()?.child("queries");
  signature(ty,"impl<'tcx>rustc_attr_ir::HasAttrs<'tcx,TyCtxt<'tcx>>for DefId{fn get_attrs(self,tcx:&TyCtxt<'tcx>)->&'tcx[rustc_attr_ir::Attribute]{");
  for(const q of ["type_of(key:DefId)->ty::EarlyBinder<'tcx,Ty<'tcx>>","associated_item(key:DefId)->ty::AssocItem",
    "impl_item_implementor_ids(impl_id:DefId)->&'tcx DefIdMap<DefId>","impl_parent(def_id:DefId)->Option<DefId>",
    "defaultness(def_id:DefId)->hir::Defaultness","def_span(def_id:DefId)->Span",
    "specialization_graph_of(trait_id:DefId)->Result<&'tcx specialization_graph::"+graph+",ErrorGuaranteed>"])signature(queries,"query "+q+"{");
  signature(ty.child("assoc"),"pub fn defaultness(&self,tcx:TyCtxt<'_>)->hir::Defaultness{");
  signature(binding,"pub fn dcx(self)->DiagCtxtHandle<'tcx>{");
  signature(binding,"pub fn features(self)->&'tcx rustc_feature::Features{");
  signature(find(binding,"DiagCtxtHandle").owner,"pub fn emit_err(self,err:impl Diagnostic<'a>)->ErrorGuaranteed{");
  signature(find(ty,"rustc_type_ir::EarlyBinder").owner,"pub fn instantiate_identity(self)->Unnormalized<I,T>{");
  signature(find(ty,"rustc_type_ir::Unnormalized").owner,"pub fn skip_normalization(self)->T{");
  signature(find(s,"TypeVisitableExt").owner,"fn error_reported(&self)->Result<(),I::ErrorGuaranteed>;");
  const attr=attributePatterns(s,"find_attr",rustTokens("tcx,trait_id,RustcStrictCoherence(span)=>*span"),"tcx","trait_id","RustcStrictCoherence(span)","*span");
  need(attr.get("RustcStrictCoherence")?.tuple?.flat().join("")==="Span","strict coherence span");
  const tag=[...attr.keys()].indexOf("RustcStrictCoherence");
  const here=ctx.relative(s),diagnostics=ctx.link(diag),key=keyType(ctx);
  ctx.provide(s,"api",`import type {${graph==="Graph"?graph:graph+" as Graph"}} from "${here}";
import type {StrictCoherenceNeedsNegativeCoherence as Diagnostic} from "${diagnostics}";

export type Option<T>=T|undefined;
export type Result<T,E>={ok:true,value:T,error?:undefined}|{ok:false,error:E,value?:undefined};
export const None=undefined;
export function Some<T>(v:T){return v}
class Outcome<T,E,Ok extends boolean>{constructor(readonly value:T,readonly error:E,readonly ok:Ok){}}
export function Ok<T>(value:T){return new Outcome(value,undefined,true)}
export function Err<E extends {}>(error:E){return new Outcome(undefined,error,false)}
export type Vec<T>=T[];
export type ErrorGuaranteed={readonly reported:string};
export type bool=boolean;
export type SimplifiedType=${key};
export const FxIndexMap=Map;
type Span={lo:number,hi:number};
type StrictCoherenceNeedsNegativeCoherence={[K in keyof Diagnostic]:Span};
export const RustcStrictCoherence=${tag};
type Attr={tag:1|2}|{tag:0,v0:number|{tag:number}|{tag:typeof RustcStrictCoherence,v0:Span}};
export interface DefId{readonly index:number;readonly krate:number;clone():DefId;is_local():boolean;get_attrs(tcx:TyCtxt):readonly Attr[];debug():string}
export function eq(a:DefId,b:DefId){return a.index===b.index&&a.krate===b.krate}
export function panic(msg:string,child:DefId):never{throw new Error(msg.replace("{child:?}",child.debug()))}
export function find_attr(tcx:TyCtxt,id:DefId,kind:typeof RustcStrictCoherence):Option<Span>{
 for(const attr of id.get_attrs(tcx)){
   if(attr.tag===0&&typeof attr.v0!=="number"&&attr.v0.tag===kind&&"v0" in attr.v0)return attr.v0.v0;
 }
 return None;
}
export function StrictCoherenceNeedsNegativeCoherence(fields:StrictCoherenceNeedsNegativeCoherence){return fields}
export class Ref<V>{
  constructor(readonly value:Option<V>){}
  unwrap_or(fallback:V):V{return this.value===None?fallback:this.value}
  unwrap_or_else(f:()=>never):V{return this.value===None?f():this.value;}
}
import {DefIdMap as Storage} from "@rc2ts/collections";
export class DefIdMap<V extends {}>{
 private readonly entries=new Storage<V>();
 insert(id:DefId,value:V){return this.entries.insert(id,value)??None}
 get(id:DefId){return new Ref(this.entries.get(id)??None)}
}
export const Default={default<T extends {}>(){return new DefIdMap<T>()}};
export abstract class Iterator<T>{
 abstract next():Option<T>;
 find_map<U>(f:(t:T)=>Option<U>):Option<U>{
    for(let v=this.next();v!==None;v=this.next()){
       const r=f(v);if(r!==None)return r;
    }
    return None;
 }
}
type Defaultness={is_default():boolean};
export namespace ty{export interface AssocItem{defaultness(tcx:TyCtxt):Defaultness}}
export interface TyCtxt<C=unknown>{
 features():{with_negative_coherence():boolean};
 dcx():{emit_err(diag:StrictCoherenceNeedsNegativeCoherence):unknown};
 def_span(id:DefId):Span&{readonly ctxt?:C};
 associated_item(id:DefId):ty.AssocItem;
 impl_item_implementor_ids(id:DefId):DefIdMap<DefId>;
 impl_parent(id:DefId):Ref<DefId>;
 defaultness(id:DefId):Defaultness;
 specialization_graph_of(id:DefId):Result<Graph,ErrorGuaranteed>;
 type_of(id:DefId):{instantiate_identity():{skip_normalization():{error_reported():Result<void,ErrorGuaranteed>}}};
}
`);
  return {spec,api:ctx.relative(s,"api")};
}

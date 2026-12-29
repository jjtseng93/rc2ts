import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {renderKeywords} from "./symbol-fragment";
import {need} from "./traversal-model";
import type {Directives,ResolveUse} from "./use";

export function regionBindings(ctx:RecordIndex,d:Directives,resolve:ResolveUse){
  const s=ctx.scope;
  const macros=new Set(["StableHash","TyDecodable","TyEncodable"]),specs=new Set<string>();
  const imports=["rustc_hir::def_id::DefId","rustc_macros::StableHash","rustc_macros::TyDecodable","rustc_macros::TyEncodable",
    "rustc_span::Symbol","rustc_span::kw","rustc_type_ir::RegionVid","rustc_type_ir::LateParamRegion","rustc_type_ir::Region",
    "rustc_type_ir::RegionKind","crate::ty","crate::ty::BoundVar","crate::ty::TyCtxt"];
  need(!d.modules.length&&d.uses.length===imports.length,"imports");
  for(const [i,u] of d.uses.entries()){
    const name=u.path.at(-1);
    need(!u.glob&&!u.extern&&u.path.join("::")===imports[i]&&u.local===(i>=7&&i<=9?"Ir"+name:name)&&
      (i===6?u.vis==="pub":!u.vis),"region import "+JSON.stringify(u));
    if(!macros.delete(u.local))continue;
    const dep=resolve.deriveType?.(u);
    need(s.find(u.path)?.owner.id==="rustc_macros"&&dep?.name===u.local&&!dep.attribute&&resolve.isDerive?.(u.local,[]),"region derives");
    specs.add(dep.spec);
  }
  need(specs.size===1&&!macros.size&&s.primitive("u32")&&s.primitive("bool")&&
    ["Option","Some","None","write"].every(n=>s.prelude(n)),"region prelude");
  const ids=definition(s,"DefId","struct","rustc_span::def_id");
  const sym=definition(s,"Symbol","struct","rustc_span::symbol");
  const tcx=definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  const ir=s.find(["IrRegion"])?.owner;
  const kind=s.find(["IrRegionKind"])?.owner;
  const binder=definition(s,"ty::BoundRegionKind","type","rustc_middle::ty::sty").find(["ir","BoundRegionKind"])?.owner;
  const inherent=definition(s,"rustc_type_ir::inherent::RegionName","trait","rustc_type_ir::inherent");
  need(ir?.id==="rustc_type_ir::sty"&&kind?.id==="rustc_type_ir::region_kind"&&binder?.id==="rustc_type_ir::binder"&&
    s.find(["BoundVar"])?.indexType&&s.find(["RegionVid"])?.owner.id===kind.id&&s.find(["IrLateParamRegion"])?.owner.id===ir.id,
    "expected compiler region indices and type family");
  definition(s,"rustc_type_ir::inherent::ParamLike","trait",inherent.id);
  definition(s,"rustc_type_ir::inherent::DefIdGetter","trait",inherent.id);
  signature(inherent,"pub trait ParamLike:Copy+Debug+Hash+Eq{fn index(self)->u32;}");
  signature(inherent,"pub trait RegionName<I:Interner>:Copy+Hash+PartialEq+Eq+Debug{fn get_name(&self,interner:I)->Option<I::Symbol>;fn is_named(&self,interner:I)->bool;}");
  signature(inherent,"pub trait DefIdGetter<I:Interner>:Copy+Hash+PartialEq+Eq+Debug{fn get_def_id(self)->Option<I::DefId>;}");
  signature(ir,"pub struct LateParamRegion<I:Interner>{pub scope:I::DefId,pub kind:I::LateParamRegionKind,}");
  signature(ir,"pub struct Region<I:Interner>(pub I::InternedRegionKind);");
  signature(ir,"pub fn kind(self)->RegionKind<I>");
  const interner=tcx.child("impl_interner"),ty=tcx.parent?.();
  need(ty&&interner,"middle interner");
  signature(ty,"pub fn item_name(self,id:impl IntoQueryKey<DefId>)->Symbol");
  for(const n of ["DefId","Symbol","ErrorGuaranteed"])signature(interner,"type "+n+"="+n+";");
  signature(interner,"type EarlyParamRegion=ty::EarlyParamRegion;");
  signature(interner,"type LateParamRegionKind=ty::LateParamRegionKind;");
  signature(interner,"type InternedRegionKind=Interned<'tcx,ty::RegionKind<'tcx>>;");
  const mac=s.macro(["rustc_data_structures","static_assert_size"]);
  need(mac?.owner.id==="rustc_index"&&mac.name==="static_assert_size"&&resolve.cfg?.has("target_pointer_width=64"),"size assertion");
  signature(mac.owner,"macro_rules! static_assert_size { ($ty:ty,$size:expr)=>{const _:[();$size]=[();::std::mem::size_of::<$ty>()];}; }");
  signature(ids,"pub index:DefIndex,pub krate:CrateNum,");
  need(ids.find(["DefIndex"])?.indexType&&ids.find(["CrateNum"])?.indexType,"definition indices");
  signature(sym,"pub struct Symbol(SymbolIndex);");
  signature(binder,"pub enum BoundRegionKind<I:Interner>{Anon,NamedForPrinting(I::Symbol),Named(I::DefId),ClosureEnv,}");
  signature(binder,"pub struct BoundRegion<I:Interner>{#[lift(identity)]pub var:ty::BoundVar,pub kind:BoundRegionKind<I>,}");
  signature(binder,"pub enum BoundVarIndexKind{Bound(DebruijnIndex),Canonical,}");
  signature(binder,"pub type PlaceholderRegion<I>=ty::Placeholder<I,BoundRegion<I>>;");
  signature(binder,"pub struct Placeholder<I:Interner,T>{#[lift(identity)]pub universe:UniverseIndex,pub bound:T,#[type_foldable(identity)]#[type_visitable(ignore)]_tcx:PhantomData<fn()->I>,}");
  signature(kind,"pub enum RegionKind<I:Interner>{ReEarlyParam(I::EarlyParamRegion),ReBound(BoundVarIndexKind,BoundRegion<I>),ReLateParam(LateParamRegion<I>),ReStatic,ReVar(RegionVid),RePlaceholder(PlaceholderRegion<I>),ReErased,ReError(I::ErrorGuaranteed),}");
  need(ctx.load(kind)?.includes("export {RegionVid, RegionKind};"),"translated region kind");
  const keys=renderKeywords(sym.source().tokens);
  need(keys.includes("    UnderscoreLifetime:"),"underscore lifetime");
  const kw=ctx.provide(sym,"kw",keys),source=ctx.link(kind);
  // These are the checked variant layouts and call adapters. All user arms stay in the original module.
  ctx.provide(s,"api",`import type {LateParamRegionKind,EarlyParamRegion} from "${ctx.relative(s)}"
import type {RegionKind as IR} from "${source}"
import type {Interner} from "${ctx.relative(kind,"api")}"
export {RegionVid} from "${source}"
export {kw} from "${kw}"
export {type u32,type bool,type Option,Some,None,write_pair as write} from "@rc2ts/compat";
export type Symbol=string
export interface DefId{readonly index:number;readonly krate:number}
export interface TyCtxt<tcx=unknown>{item_name(id:DefId):Symbol}
interface Bindings extends Interner{
    DefId:DefId
    Symbol:Symbol
    EarlyParamRegion:EarlyParamRegion&Interner["EarlyParamRegion"]
    LateParamRegionKind:LateParamRegionKind
}
export type RegionKind<I extends TyCtxt>=IR<I&Bindings>
export interface Region<I extends TyCtxt>{kind():RegionKind<I>}
export interface LateParamRegion<I extends TyCtxt>{scope:DefId;kind:LateParamRegionKind}
export interface BoundVar{as_u32():number}
export namespace ty{
    export const BoundRegionKind={Anon:"Anon",Named:"Named",ClosureEnv:"ClosureEnv",NamedForPrinting:"NamedForPrinting"} as const
    export type BoundRegionKind={tag:"Anon"|"ClosureEnv";name:null;def_id:null}|{tag:"Named";def_id:DefId;name:null}|{tag:"NamedForPrinting";name:Symbol;def_id:null}
}
export namespace rustc_type_ir.inherent{
    export interface ParamLike<T>{index(self:T):number}
    export interface RegionName<I,T>{get_name(self:T,tcx:I):Symbol|null;is_named(self:T,tcx:I):boolean}
    export interface DefIdGetter<I,T>{get_def_id(self:T):DefId|null}
}
export namespace std.fmt{
    export type Formatter=import("@rc2ts/compat").fmt.Formatter
    export type Result=import("@rc2ts/compat").fmt.Result
    export interface Debug<T>{fmt(self:T,f:Formatter):Result}
}
type Shape={Anon:[number];NamedAnon:[number,Symbol];Named:[DefId];ClosureEnv:[]}
type Payload=Readonly<{tag:"Named";def_id:DefId;index:null;name:null}|{tag:"Anon";index:number;def_id:null;name:null}|{tag:"NamedAnon";index:number;name:Symbol;def_id:null}|{tag:"ClosureEnv";index:null;name:null;def_id:null}>
export class Variant<S extends Shape>{
    constructor(readonly data:Payload){}
    static get tag(){return {Anon:"Anon",NamedAnon:"NamedAnon",Named:"Named",ClosureEnv:"ClosureEnv"} as const}
    static Anon<T>(this:new(data:Payload)=>T,index:number){return new this({tag:"Anon",index,name:null,def_id:null})}
    static NamedAnon<T>(this:new(data:Payload)=>T,index:number,name:Symbol){return new this({tag:"NamedAnon",index,name,def_id:null})}
    static Named<T>(this:new(data:Payload)=>T,def_id:DefId){return new this({tag:"Named",def_id,index:null,name:null})}
    static ClosureEnv<T>(this:new(data:Payload)=>T){return new this({tag:"ClosureEnv",def_id:null,index:null,name:null})}
}
export const match={
    bound<R>(br:ty.BoundRegionKind,a:"Anon",anon:()=>R,n:"Named",named:(d:DefId)=>R,c:"ClosureEnv",closure:()=>R,p:"NamedForPrinting",print:(s:string)=>R):R{
        switch(br.tag){
            case a:return anon()
            case n:return named(br.def_id)
            case c:return closure()
            case p:return print(br.name)
        }
    },
    name<R>(v:Variant<Shape>,n:"Named",named:(d:DefId)=>R,p:"NamedAnon",print:(n:number,s:string)=>R,other:()=>R):R{
        const data=v.data
        switch(data.tag){
            case n:return named(data.def_id)
            case p:return print(data.index,data.name)
            default:return other()
        }
    },
    id<R>(v:Variant<Shape>,n:"Named",named:(d:DefId)=>R,other:()=>R):R{
        const data=v.data
        return data.tag===n?named(data.def_id):other()
    }
}
`);
  return {spec:[...specs][0],api:ctx.relative(s,"api")};
}

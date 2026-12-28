// Validate all borrowed interner operations and reuse the generated
// unit visitor for default methods. The adapter holds only overrides;
// the computation and each branch stay in the visitor's own module.
import {delayedStorage} from "./delayed-storage";
import {definition} from "./expansion-bridge";
import {binding} from "./flow-bindings";
import {signature} from "./lint-handler";
import {decl} from "./receiver-types";
import {variants} from "./record-fields";
import {testProviderTokens,type RecordIndex,type RecordScope} from "./record-index";
import {need} from "./traversal-model";
import {typeVisitor} from "./type-visitation";
import {emitted} from "./word-codec";

function types(s:RecordScope){
  const root=definition(s,"UniverseIndex","struct","rustc_type_ir");
  need(s.find(["UniverseIndex"])?.indexType&&s.primitive("bool")&&s.prelude("Default")&&
    s.prelude("assert")&&!s.macro(["assert"])&&s.macro(["instrument"])?.owner.id==="tracing_attributes","universe prelude");
  signature(root,"pub const ROOT:UniverseIndex=UniverseIndex::ZERO;");
  const cx=definition(s,"InferCtxtLike","trait","rustc_type_ir::infer_ctxt");
  signature(cx,"type Interner:Interner;");
  signature(cx,"fn deeply_resolve_ignoring_regions<T>(&self,value:T)->T where T:TypeFoldable<Self::Interner>;");
  signature(cx,"fn shallow_resolve_region_var(&self,vid:ty::RegionVid)->Region<Self::Interner>;");
  for(const [name,slot,id] of [["ty","ty","TyVid"],["region","lt","RegionVid"],["const","ct","ConstVid"]]){
    signature(cx,"fn universe_of_"+name+"(&self,"+slot+":ty::"+id+")->Option<ty::UniverseIndex>;");
    need(cx.find(["ty",id])?.indexType,"variable index "+id);
  }
  signature(definition(s,"Interner","trait","rustc_type_ir::interner"),"type Ty:Ty<Self>;");
  const ty=definition(s,"crate::inherent::Ty","trait","rustc_type_ir::inherent");
  signature(ty,"pub trait Ty<I:Interner<Ty=Self>>:Copy+Debug+Hash+Eq+Into<I::GenericArg>+Into<I::Term>+IntoKind<Kind=ty::TyKind<I>>+TypeSuperVisitable<I>");
  signature(ty,"pub trait IntoKind{type Kind;fn kind(self)->Self::Kind;}");
  signature(definition(s,"Const","struct","rustc_type_ir::sty::consts"),"pub fn kind(self)->ConstKind<I>{*self.0.get()}");
  signature(definition(s,"Region","struct","rustc_type_ir::sty"),"pub fn kind(self)->RegionKind<I>{self.0.get()}");
  signature(definition(s,"TypeFoldable","trait","rustc_type_ir::fold"),"pub trait TypeFoldable<I:Interner>:TypeVisitable<I>+Clone");
  const visit=definition(s,"TypeVisitor","trait","rustc_type_ir::visit");
  for(const id of ["TypeVisitable","TypeSuperVisitable","TypeVisitableExt"])
    need(binding(s,id,"trait").owner===visit,"visitable trait "+id);
  signature(visit,"pub trait TypeVisitableExt<I:Interner>:TypeVisitable<I>{fn has_type_flags(&self,flags:TypeFlags)->bool;");
  signature(visit,"fn has_infer(&self)->bool{self.has_type_flags(TypeFlags::HAS_INFER)}");
  signature(visit,"fn has_placeholders(&self)->bool{self.has_type_flags(TypeFlags::HAS_PLACEHOLDER)}");
  signature(visit,"impl<I:Interner,T:TypeVisitable<I>> TypeVisitableExt<I> for T{fn has_type_flags(&self,flags:TypeFlags)->bool{self.visit_with(&mut HasTypeFlagsVisitor{flags})==ControlFlow::Break(FoundFlags)}");
  const regions=definition(s,"RegionKind","enum","rustc_type_ir::region_kind");
  signature(regions,`pub enum RegionKind<I:Interner>{
    ReEarlyParam(I::EarlyParamRegion),ReBound(BoundVarIndexKind,BoundRegion<I>),ReLateParam(LateParamRegion<I>),
    ReStatic,ReVar(RegionVid),RePlaceholder(PlaceholderRegion<I>),ReErased,ReError(I::ErrorGuaranteed),
  }`);
  signature(root.child("binder"),"pub struct Placeholder<I:Interner,T>{#[lift(identity)] pub universe:UniverseIndex,pub bound:T,");
  const kinds=definition(s,"TyKind","enum","rustc_type_ir::ty_kind");
  need(binding(s,"InferTy","enum").owner===kinds,"ty variables");
  signature(kinds,"pub enum InferTy{TyVar(TyVid),IntVar(IntVid),FloatVar(FloatVid),FreshTy(u32),FreshIntTy(u32),FreshFloatTy(u32),}");
  const consts=definition(s,"ConstKind","enum","rustc_type_ir::const_kind");
  need(definition(s,"rustc_type_ir::InferConst","enum","rustc_type_ir::const_kind")===consts,"const variables");
  signature(consts,"pub enum InferConst{Var(ConstVid),Fresh(u32),}");
  return visit;
}

function otherVariants(s:RecordScope,prefix:string){
  const {row}=decl(binding(s,prefix+"Kind","enum"));
  const arms=variants(row.slice(row.indexOf("{")+1,-1));
  need(arms.get("Placeholder")?.tuple?.length===1&&arms.get("Placeholder")?.tuple?.[0].join("")==="ty::Placeholder"+(prefix==="Ty"?"Type":prefix)+"<I>"&&
    arms.get("Infer")?.tuple?.length===1&&arms.get("Infer")?.tuple?.[0].join("")==="Infer"+prefix,"variable variants");
  arms.delete("Placeholder");arms.delete("Infer");
  return [...arms.keys()].map(k=>JSON.stringify(k)).join("|");
}

export function universeInputs(ctx:RecordIndex,member:string){
  const s=ctx.scope,owner=types(s),b=binding(s,"DelayedSet","struct");
  const store=delayedStorage(testProviderTokens(b.owner),{recordIndex:()=>({...ctx,scope:b.owner})});
  need(store&&store.includes("class "+b.name+"<")&&store.includes("static default<")&&
    store.includes("insert(this: {}, value:")&&store.includes("contains(this: {}, value:"),"delayed set");
  emitted(ctx,b,store);
  typeVisitor(ctx,owner);
  // The ordinary Region contract exposes 'node'. Also keep typed slots
  // for the two inspected variants, constructed from that same payload.
  ctx.provide(s,"api",`import type {Interner as Base} from ${JSON.stringify(ctx.relative(owner,"inputs"))};
import {TypeSuperVisitable,TypeVisitor as BaseVisitor} from ${JSON.stringify(ctx.relative(owner,"visitor"))};
export {type TypeSuperVisitable};
export {debug,type bool} from "@rc2ts/linked";
export {instrument_ret} from "@rc2ts/flow";
import {assert as check} from "@rc2ts/compat";
export function assert(v:boolean,msg:string,x:unknown){if(!v)check(v,msg,x,x)}
export type UniverseIndex=number
export const UniverseIndex={ROOT:0}
export const max=Math.max
export interface TypeVisitableExt{
    has_placeholders():boolean
    has_infer():boolean
}
export interface TypeVisitable<I extends Interner> extends TypeVisitableExt{
    visit_with(visitor:BaseVisitor<I>):void
}
export type TypeFoldable<I extends Interner>=TypeVisitable<I>
export interface Interner extends Base{
    readonly Ty:Ty<this>
}
export const TyKind={Placeholder:"Placeholder",Infer:"Infer"} as const
export const ConstKind={Placeholder:"Placeholder",Infer:"Infer"} as const
export const InferTy={TyVar:"TyVar"} as const
export const InferConst={Var:"Var"} as const
export const RegionKind={RePlaceholder:5,ReVar:4} as const
type Placeholder={universe:UniverseIndex}
type InferTy={tag:"TyVar"|"IntVar"|"FloatVar"|"FreshTy"|"FreshIntTy"|"FreshFloatTy";data:number}
type InferConst={tag:"Var"|"Fresh";data:number}
type TyKind={tag:"Placeholder";inf:null;p:Placeholder}|{tag:"Infer";p:null;inf:InferTy}|{tag:${otherVariants(s,"Ty")};data?:unknown}
type ConstKind={tag:"Placeholder";inf:null;p:Placeholder}|{tag:"Infer";p:null;inf:InferConst}|{tag:${otherVariants(s,"Const")};data:unknown}
export function RePlaceholder(p:Placeholder){
    return {tag:RegionKind.RePlaceholder,p,vid:null,node:p} as const
}
export function ReVar(vid:number){
    return {tag:RegionKind.ReVar,p:null,vid,node:vid} as const
}
type RegionKind=ReturnType<typeof RePlaceholder>|ReturnType<typeof ReVar>|{tag:0|1|2|3|6;node:unknown}|{tag:7;guar:unknown}
export interface Ty<I extends Interner> extends TypeSuperVisitable<I>,TypeVisitableExt{kind():TyKind}
export interface Const<I extends Interner> extends TypeSuperVisitable<I>,TypeVisitableExt{kind():ConstKind}
export interface Region<I extends Interner>{kind():RegionKind}
type Maybe={unwrap():UniverseIndex}
export interface InferCtxtLike<I extends Interner>{
    deeply_resolve_ignoring_regions<T extends TypeFoldable<I>>(value:T):T
    shallow_resolve_region_var(x:number):Region<I>
    universe_of_ty(x:number):Maybe
    universe_of_const(x:number):Maybe
    universe_of_region(x:number):Maybe
}
type Overrides<I extends Interner>={
  ${member}():UniverseIndex
  visit_ty(t:I["Ty"]):void
  visit_const(c:Const<I>):void
  visit_region(r:Region<I>):void
}
export class TypeVisitor<I extends Interner> extends BaseVisitor<I>{
  constructor(private methods:Overrides<I>){super()}
  ${member}(){return this.methods.${member}()}
  visit_ty(t:I["Ty"]){this.methods.visit_ty(t)}
  visit_const(c:Const<I>){this.methods.visit_const(c)}
  visit_region(r:Region<I>){this.methods.visit_region(r)}
}
`);
  return {api:ctx.relative(s,"api"),cache:ctx.link(b.owner)};
}

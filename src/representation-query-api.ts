import {parts} from "./item-syntax";
import {groupEnd} from "./rust";
import {bind,type Captures} from "./choice-head";
import {binding} from "./flow-bindings";
import {signature,variantTags} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import type {Directives} from "./use";

export function representationInputs(ctx:RecordIndex,d:Directives,a:Captures){
  const s=ctx.scope;
  const uses=["rustc_hir::def::DefKind","rustc_index::bit_set::DenseBitSet","rustc_middle::query::Providers",
    "rustc_middle::ty","rustc_middle::ty::Ty","rustc_middle::ty::TyCtxt","rustc_span::bug","rustc_span::def_id::LocalDefId"];
  need(!d.modules.length&&d.uses.length===uses.length&&d.uses.every((u,i)=>!u.glob&&!u.vis&&
    !u.extern&&u.path.join("::")===uses[i]&&u.local===u.path.at(-1)),"representation imports");
  const def=binding(s,"DefKind","enum").owner,ids=binding(s,"LocalDefId","struct").owner;
  const q=binding(s,"Providers","struct").owner,ty=binding(s,"Ty","struct").owner;
  const storage=binding(s,"DenseBitSet","struct").owner;
  const ir=ty.child("sty")?.find(["ir","TyKind"])?.owner.parent?.();
  need(def.id==="rustc_hir::def"&&ids.id==="rustc_span::def_id"&&storage.id==="rustc_index::bit_set"&&
    q.id==="rustc_middle::queries"&&ty.id==="rustc_middle::ty"&&ir?.id==="rustc_type_ir"&&
    binding(s,"TyCtxt","struct").owner.parent?.()===ty&&s.macro(["bug"])?.owner.id==="rustc_span::macros",
    "representation input bindings");
  const t=ir.child("ty_kind"),g=ir.child("generic_arg");
  need(t&&g&&ty.child("generic_args")?.find(["rustc_type_ir","GenericArgKind"])?.owner===g,"type and argument variants");
  const defRow=def.source().items.get("DefKind")!.row;
  const variants=parts(defRow.slice(defRow.indexOf("{")+1,-1),true);
  for(const v of ["Struct","Union","Enum","Field"])need(variants.some(row=>row.length===1&&row[0]===v),v);
  for(const v of ["Adt(I::AdtDef,I::GenericArgs),","Array(I::Ty,Const<I>),","Tuple(I::Tys),","Param(I::ParamTy),"])signature(t,v);
  signature(g,"Type(I::Ty),");
  signature(ty.child("sty"),"pub fn kind(self)->TyKind<'tcx>{**self.0.0}");
  signature(ty.child("sty"),"pub struct ParamTy{pub index:u32,pub name:Symbol,}");
  signature(ty.child("generic_args"),"pub fn kind(self)->GenericArgKind<'tcx>{");
  signature(ty.child("generics"),"pub own_params:Vec<GenericParamDef>,");
  signature(ty.child("adt"),"pub fn variants(self)->&'tcx IndexSlice<VariantIdx,VariantDef>{&self.0.0.variants}");
  signature(ty.child("adt"),"pub fn did(self)->DefId{self.0.0.did}");
  signature(ty,"pub fields:IndexVec<FieldIdx,FieldDef>,");
  signature(ty,"pub struct FieldDef{pub did:DefId,");
  signature(ids,"pub struct LocalDefId{pub local_def_index:DefIndex,}");
  signature(ids,"pub fn expect_local(self)->LocalDefId{match self.as_local(){");
  signature(ids,"pub fn as_local(self)->Option<LocalDefId>{self.is_local().then(||LocalDefId{local_def_index:self.index})}");
  signature(ir.child("binder"),"pub fn instantiate_identity(self)->Unnormalized<I,T>{Unnormalized::new(self.value)}");
  signature(ir.child("unnormalized"),"pub fn skip_norm_wip(self)->T{self.value}");
  signature(storage,"pub fn new_empty(domain_size:usize)->DenseBitSet<T>{");
  signature(storage,"pub fn contains(&self,value:T)->bool{");
  signature(storage,"pub fn insert(&mut self,value:T)->bool{");
  signature(q.parent?.()?.child("query")?.child("calls"),"pub fn ensure_ok(self)->TyCtxtEnsureOk<'tcx>{TyCtxtEnsureOk{tcx:self}}");
  const check=a.check_representability[0],adt=a.check_representability_adt_ty[0],params=a.params_in_repr[0];
  for(const query of [check+"(key:LocalDefId)",adt+"(key:Ty<'tcx>)",
    params+"(key:DefId)->&'tcx rustc_index::bit_set::DenseBitSet<u32>",
    "adt_def(key:DefId)->ty::AdtDef<'tcx>","generics_of(key:DefId)->&'tcx ty::Generics",
    "type_of(key:DefId)->ty::EarlyBinder<'tcx,Ty<'tcx>>","def_kind(def_id:DefId)->DefKind"])
    signature(q,"query "+query+"{");
  const tokens=q.source().tokens;
  for(const key of [check,adt,params]){
    const pos=tokens.findIndex((t,i)=>t==="query"&&tokens[i+1]===key);
    const body=tokens.indexOf("{",pos);
    const opts=key===params?"arena_cache no_hash separate_provide_extern":"handle_cycle_error no_force";
    need(body>pos&&bind(tokens.slice(body,groupEnd(tokens,body)),"{desc @@description "+opts+"}"),key+" query options");
  }
  const tagNames=t.source().items.get("TyKind")!;
  const members=parts(tagNames.row.slice(tagNames.row.indexOf("{")+1,-1),true).map(row=>row[0]);
  // Keep concrete storage for each element type. Native AOT otherwise
  // merges nested iterator results of fields, types and generic arguments.
  ctx.provide(s,"inputs",`import type {DenseBitSet} from "@rc2ts/collections"
export {DenseBitSet} from "@rc2ts/collections"
export {bug,type u32} from "@rc2ts/compat"

${variantTags(def,"DefKind")}
${variantTags(t,"TyKind")}
${variantTags(g,"GenericArgKind")}
export const ty={
${members.map(k=>"    "+k+":TyKind."+k+",").join("\n")}
    GenericArgKind
} as const
export interface LocalDefId { readonly local_def_index:number }
export interface DefId {
    as_local():LocalDefId|null
    expect_local():LocalDefId
}
export interface Variant { readonly fields:Fields }
export interface AdtDef {
    variants():readonly Variant[]
    did():DefId
}
export class Fields {
    constructor(readonly values:readonly {did:DefId}[]){}
    iter(){return this.values}
}
export class Tys {
    constructor(readonly values:readonly Ty[]){}
    iter(){return this}
    for_each(f:(item:Ty)=>void){for(const item of this.values)f(item)}
}
export class Args {
    constructor(readonly values:readonly GenericArg[]){}
    iter(){return this}
    enumerate(){
        let i=0
        const out:{i:number,arg:GenericArg}[]=[]
        for(const arg of this.values)out.push({i:i++,arg})
        return out
    }
}
export interface GenericArg { kind():
    | {tag:GenericArgKind.Type,ty:Ty}
    | {tag:Exclude<GenericArgKind,GenericArgKind.Type>}
}
export interface Ty { kind():
    | {tag:TyKind.Adt,adt:AdtDef,args:Args}
    | {tag:TyKind.Array,ty:Ty}
    | {tag:TyKind.Tuple,tys:Tys}
    | {tag:TyKind.Param,param:{readonly index:number}}
    | {tag:Exclude<TyKind,TyKind.Adt|TyKind.Array|TyKind.Tuple|TyKind.Param>}
}
interface Ensure {
    ${check}(def_id:LocalDefId):void
    ${adt}(ty:Ty):void
}
export interface TyCtxt {
    ensure_ok():Ensure
    def_kind(key:LocalDefId):{tag:DefKind,debug():string}
    adt_def(key:LocalDefId):AdtDef
    type_of(key:LocalDefId|DefId):{instantiate_identity():{skip_norm_wip():Ty}}
    generics_of(key:LocalDefId):{readonly own_params:{len():number}}
    ${params}(key:DefId):DenseBitSet<number>
}
export interface Providers {
    ${check}?:(tcx:TyCtxt,def_id:LocalDefId)=>void
    ${adt}?:(tcx:TyCtxt,ty:Ty)=>void
    ${params}?:(tcx:TyCtxt,def_id:LocalDefId)=>DenseBitSet<number>
}
`);
  return ctx.relative(s,"inputs");
}

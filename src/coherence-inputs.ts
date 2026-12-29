import {basename} from "node:path";
import {diagnosticValues} from "./nested-diagnostics";
import {definition} from "./expansion-bridge";
import {attributePatterns,unitAttribute} from "./lint-find";
import {signature} from "./lint-handler";
import {find} from "./query-contract";
import type {RecordIndex} from "./record-index";
import {rustTokens} from "./rust";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import type {Directives} from "./use";

function bindings(ctx:RecordIndex,d:Directives){
  const imports=new Set(["rustc_attr_ir::find_attr","rustc_hir","rustc_hir::def::DefKind","rustc_hir::def_id::DefId","rustc_hir::def_id::LocalDefId",
    ...["SimplifiedType","TreatParams","simplify_type"].map(n=>"rustc_middle::ty::fast_reject::"+n),
    "rustc_middle::ty","rustc_middle::ty::CrateInherentImpls","rustc_middle::ty::Ty","rustc_middle::ty::TyCtxt","rustc_span::ErrorGuaranteed","rustc_span::bug","crate::diagnostics"]);
  for(const u of d.uses)need(!u.glob&&!u.extern&&!u.vis&&(u.local===u.path.at(-1)||u.local==="hir"&&u.path.join("")==="rustc_hir")&&
    imports.delete(u.path.join("::")),"coherence import "+u.local);
  const s=ctx.scope;
  need(!d.modules.length&&!imports.size&&["Default","Vec","Result","Some","None","Ok","Err","matches","unreachable","unimplemented"].every(k=>s.prelude(k)),"coherence prelude");
  const ids=definition(s,"DefId","struct","rustc_span::def_id");
  definition(s,"LocalDefId","struct",ids.id);
  definition(s,"ErrorGuaranteed","struct","rustc_span");
  signature(ids,"pub fn as_local(self)->Option<LocalDefId>");
  signature(ids,"pub fn to_def_id(self)->DefId");
  signature(ids,"pub struct DefId{pub index:DefIndex,pub krate:CrateNum,}");
  const ty=definition(s,"CrateInherentImpls","struct","rustc_middle::ty");
  definition(s,"Ty","struct",ty.id);
  const context=definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  const q=ty.parent?.()?.child("queries"),hir=ty.parent?.()?.child("hir")?.child("map");
  for(const query of ["type_of(key:DefId)->ty::EarlyBinder<'tcx,Ty<'tcx>>","associated_item_def_ids(key:DefId)->&'tcx[DefId]",
    "crate_inherent_impls(k:())->(&'tcx CrateInherentImpls,Result<(),ErrorGuaranteed>)","def_kind(def_id:DefId)->DefKind","def_span(def_id:DefId)->Span"]){
    signature(q,"query "+query+"{");
  }
  signature(context,"pub fn dcx(self)->DiagCtxtHandle<'tcx>{");
  signature(context,"pub fn features(self)->&'tcx rustc_feature::Features{");
  signature(find(context,"DiagCtxtHandle").owner,"pub fn emit_err(self,err:impl Diagnostic<'a>)->ErrorGuaranteed{");
  signature(hir,"pub fn hir_free_items(self)->impl Iterator<Item=ItemId>");
  signature(hir,"pub fn hir_node_by_def_id(self,id:LocalDefId)->Node<'tcx>");
  signature(hir,"pub fn hir_rustc_coherence_is_core(self)->bool");
  signature(ty.child("util"),"pub fn peel_off_free_alias_tys(self,mut ty:Ty<'tcx>)->Ty<'tcx>");
  signature(ty.child("adt"),"pub fn did(self)->DefId");
  const binder=find(ty,"rustc_type_ir::EarlyBinder").owner;
  signature(binder,"pub fn instantiate_identity(self)->Unnormalized<I,T>");
  signature(binder,"pub fn skip_binder(self)->T");
  signature(find(ty,"rustc_type_ir::Unnormalized").owner,"pub fn skip_norm_wip(self)->T");
  signature(ty,"impl<'tcx>rustc_attr_ir::HasAttrs<'tcx,TyCtxt<'tcx>>for DefId{fn get_attrs(self,tcx:&TyCtxt<'tcx>)->&'tcx[rustc_attr_ir::Attribute]{");
  signature(ty.child("print")?.child("pretty"),"pub fn def_path_str(self,def_id:impl IntoQueryKey<DefId>)->String");
  const h=definition(s,"hir::TyKind","enum","rustc_hir::hir");
  definition(s,"hir::QPath","enum",h.id);
  definition(s,"hir::ItemId","struct",h.id);
  signature(h,"pub struct ItemId{pub owner_id:OwnerId,}");
  signature(definition(s,"hir::OwnerId","struct","rustc_hir_id"),"pub struct OwnerId{pub def_id:LocalDefId,}");
  signature(h,"Path(QPath<'hir>),");
  signature(h,"Resolved(Option<&'hir Ty<'hir>>,&'hir Path<'hir>),");
  signature(definition(s,"DefKind","enum","rustc_hir::def"),"Impl{of_trait:bool,}");
  signature(definition(s,"hir::def::Res","enum","rustc_hir::def"),"Def(DefKind,DefId),");
  definition(s,"bug","macro","rustc_span::macros");
  for(const key of ["TyKind","AliasTyKind"]){
    signature(definition(s,"ty::"+key,"type","rustc_middle::ty::sty"),"pub type "+key+"<'tcx> = ir::"+key+"<TyCtxt<'tcx>>;");
  }
  const arg="self.tcx,ty_def_id,RustcHasIncoherentInherentImpls";
  const has=unitAttribute(s,"find_attr",rustTokens(arg),"self.tcx","ty_def_id","RustcHasIncoherentInherentImpls");
  const allow="RustcAllowIncoherentImpl",pattern=allow+"(_)";
  const attrs=attributePatterns(s,"find_attr",rustTokens("self.tcx,impl_item,"+pattern),"self.tcx","impl_item",pattern);
  need(attrs.get(allow)?.tuple?.flat().join("")==="Span","incoherent item attribute");
  const approved=[...attrs.keys()].indexOf(allow);
  const alias=definition(s,"SimplifiedType","type","rustc_middle::ty::fast_reject");
  const generic=definition(s,"simplify_type","fn","rustc_type_ir::fast_reject");
  definition(s,"TreatParams","enum",generic.id);
  need(ctx.load(alias)?.includes("export type SimplifiedType=import(")&&ctx.load(generic)?.includes("export function simplify_type<"),"generic simplification");
  signature(definition(generic,"ty::AliasTyKind","enum","rustc_type_ir::ty_kind"),`enum AliasTyKind<I:Interner>{
    Projection{def_id:I::TraitAssocTyId},Inherent{def_id:I::InherentAssocTyId},Opaque{def_id:I::OpaqueTyId},Free{def_id:I::FreeTyAliasId},
  }`);
  return {ty,has,approved,alias,generic};
}

// The two FxIndexMap key domains have different equality relations. A
// numeric LocalDefId and a canonical string key never alias. Keep insertion
// order and allocate each default vector only at the first insertion.
export function coherenceInputs(ctx:RecordIndex,d:Directives,diagnostics:Map<string,string[]>){
  const {ty,has,approved,alias,generic}=bindings(ctx,d);
  const s=ctx.scope,source=ctx.link(alias),api=ctx.relative(s,"api");
  const fact=diagnosticValues(s,"diagnostics",diagnostics);
  const record=ty.source().items.get("CrateInherentImpls")!;
  need(record.attrs.some(attr=>attr[0]==="derive"&&attr.includes("Default")),"map default");
  signature(ty,`pub struct CrateInherentImpls{
    pub inherent_impls:FxIndexMap<LocalDefId,Vec<DefId>>,
    pub incoherent_impls:FxIndexMap<SimplifiedType,Vec<LocalDefId>>,
  }`);
  signature(definition(ty,"FxIndexMap","type","rustc_data_structures::fx"),"pub type FxIndexMap<K,V>=indexmap::IndexMap<K,V,FxBuildHasher>;");
  need(alias.parent?.()?.id===ty.id,"type alias sibling");
  const maps=`import * as m from "./${basename(ctx.relative(ty,"entries"))}";
export class CrateInherentImpls{
    public inherent_impls=new m.LocalFxIndexMap<m.LocalDefId,m.Vec<m.DefId>>();
    public incoherent_impls=new m.FxIndexMap<m.SimplifiedType,m.Vec<m.LocalDefId>>();
}
`;
  checkSimilarity(ty.id+"::CrateInherentImpls",record.row.join(" "),maps);
  const table=ctx.provide(ty,"inherent",maps);
  const caller=ctx.provide(s,"api",`import * as ty from "${ctx.relative(generic,"api")}";
import type {CrateInherentImpls} from "${table}";
export {ty};
${fact}

export const None=null;
export function Some<T>(v:T){return v}
export interface ErrorGuaranteed{readonly reported:string}
export class Result<E>{
    constructor(readonly error:E|null){}
    and(other:Result<E>){return this.error===null?other:this}
}
export function Ok(){return new Result<ErrorGuaranteed>(None)}
export function Err(error:ErrorGuaranteed){return new Result<ErrorGuaranteed>(error)}
export function bug(msg:string,a:string,b?:string):never{
    const parts=msg.split("{:?}");
    throw Error(parts[0]+a+parts[1]+(b===undefined?"":b+parts[2]))
}
export function unreachable():never{throw Error("internal error: entered unreachable code")}
export const unimplemented=ty.unimplemented;
export interface DefId{
    readonly index:number;
    readonly krate:number;
    as_local():LocalDefId|null;
    into():DefId;
    get_attrs(tcx:TyCtxt):readonly Attr[];
}
export interface LocalDefId{
    readonly local_def_index:number;
    to_def_id():DefId;
    debug():string;
}
export interface Ty extends ty.Type<TyCtxt>{
    debug():string;
    to_string():string;
}
type Span={lo:number;hi:number};
export const RustcHasIncoherentInherentImpls=${has};
export const RustcAllowIncoherentImpl=${approved};
export type Attr={tag:1|2}|{tag:0;v0:number|{tag:number;v0?:Span}};
export function find_attr(tcx:TyCtxt,id:DefId,kind:typeof RustcHasIncoherentInherentImpls|typeof RustcAllowIncoherentImpl){
    for(const attr of id.get_attrs(tcx)){
        if(attr.tag===0){
            if(kind===RustcHasIncoherentInherentImpls&&attr.v0===kind)return true;
            if(kind===RustcAllowIncoherentImpl&&typeof attr.v0!=="number"&&attr.v0.tag===kind&&attr.v0.v0!==undefined)return true;
        }
    }
    return false;
}
export const DefKind={Impl:"Impl",TyAlias:"TyAlias"} as const;
export namespace hir{
    export const TyKind={Path:"Path"} as const;
    export const QPath={Resolved:"Resolved"} as const;
    export const Res={Def:"Def"} as const;
    export type OwnerId={def_id:LocalDefId};
    export type ItemId={owner_id:OwnerId};
    export type Resolution={tag:"Def",kind:string,def_id:DefId}|{tag:"Other"};
    export type SelfTy={tag:"Path",path:{tag:"Resolved",path:{res:Resolution}}|{tag:"Other"}}|{tag:"Other"};
}
export interface TyCtxt extends ty.Interner<TyCtxt>{
    readonly DefId:DefId;
    readonly ImplId:DefId;
    readonly Ty:Ty;
    readonly AdtDef:{did():DefId};
    readonly AliasKind:{readonly tag:"Projection"|"Inherent"|"Opaque"|"Free";readonly def_id:DefId};
    readonly arena:{
        alloc(input:CrateInherentImpls):CrateInherentImpls;
        alloc_from_iter(inputs:DefId[]):readonly DefId[];
    };
    hir_free_items():readonly hir.ItemId[];
    crate_inherent_impls():[CrateInherentImpls,Result<ErrorGuaranteed>];
    def_kind(id:DefId):{tag:"Impl";of_trait:boolean}|{tag:"Other"};
    features():{rustc_attrs():boolean};
    def_span(id:DefId):Span;
    dcx():{emit_err(diag:Diagnostic):ErrorGuaranteed};
    associated_item_def_ids(id:DefId):readonly DefId[];
    hir_node_by_def_id(id:LocalDefId):{expect_item():{expect_impl():{self_ty:{kind:hir.SelfTy}}}};
    def_path_str(id:DefId):string;
    type_of(id:DefId):{instantiate_identity():{skip_norm_wip():Ty};skip_binder():Ty};
    peel_off_free_alias_tys(t:Ty):Ty;
    hir_rustc_coherence_is_core():boolean;
}
`);
  ctx.provide(ty,"entries",`import {key,type SimplifiedKey} from "./${basename(ctx.relative(alias,"api"))}";
import type {SimplifiedType} from "${source}";
import type {DefId,LocalDefId} from "${caller}";
export type {DefId,LocalDefId,SimplifiedType};
export type Vec<T>=T[];
${tableClass("FxIndexMap","SimplifiedType","SimplifiedKey","key(k)")}${tableClass("LocalFxIndexMap","LocalDefId","number","k.local_def_index")}`);
  return {api,table,source,generic};
}

function tableClass(name:string,type:string,encoded:string,key:string){
  return `export class ${name}<K extends ${type},V>{
    private readonly rows=new Map<${encoded},V>();
    get(k:K){return this.rows.get(${key})}
    entry<T>(this:${name}<K,T[]>,k:K){
        const index=${key};
        return {or_default:()=>{
            let v=this.rows.get(index);
            if(v===undefined)this.rows.set(index,v=[]);
            return v;
        }}
    }
}
`;
}

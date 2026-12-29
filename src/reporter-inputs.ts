// Join the translated parameter folder and HIR visitors. The caller
// supplies the diagnostic context, the resolved error and interned types.
import {definition} from "./expansion-bridge";
import {read} from "./choice-head";
import {signature} from "./lint-handler";
import {stringToken} from "./record-code";
import type {RecordIndex,RecordScope} from "./record-index";
import {regionNames} from "./region-names";
import {need} from "./traversal-model";

export function reporterInputs(ctx:RecordIndex){
  const s=ctx.scope;
  const nice=definition(s,"NiceRegionError","struct","rustc_trait_selection::error_reporting::infer::nice_region_error");
  signature(nice,"error:Option<RegionResolutionError<'tcx>>,");
  signature(nice,"pub(super) fn regions(&self)->Option<(Span,ty::Region<'tcx>,ty::Region<'tcx>)>");
  const search=definition(s,"find_anon_type","fn",nice.id+"::find_anon_type");
  const util=nice.child("util");
  need(util&&util.find(["NiceRegionError"])?.owner===nice,"region parameter helpers");
  const methods=ctx.load(util),query=ctx.load(search);
  need(methods?.includes("export class NiceRegionError ")&&query?.includes("export function find_anon_type<"),"translated region helpers");
  for(const id of ["find_param_with_region","is_self_anon"])
    need(methods?.includes("static "+id+"("),"missing "+id);
  const diag=definition(s,"Diag","struct","rustc_errors::diagnostic");
  signature(diag,"pub fn emit(mut self)");
  const tcx=definition(s,"ty::TyCtxt","struct","rustc_middle::ty::context");
  const reg=definition(s,"ty::Region","type","rustc_middle::ty::region");
  need(["Option","None","Some"].every(n=>s.prelude(n)),"region prelude");
  const base=`import {NiceRegionError as Methods} from "${ctx.link(util)}";
import type * as params from "${ctx.relative(util,"api")}";
import type * as search from "${ctx.relative(search,"api")}";
import type {Option} from "@rc2ts/compat";
export {type Option,Some,None} from "@rc2ts/compat";
export {debug} from "@rc2ts/host";
export type {AnonymousParamInfo} from "${ctx.link(util)}";
type Span=params.Span;
export type LocalDefId=params.LocalDefId;
export type Ty<tcx>=search.hir.Ty<tcx>;
export interface FreeRegionInfo extends search.FreeRegionInfo{scope:LocalDefId;region_def_id:params.DefId}
export interface Region<tcx> extends params.Region {
    is_named(tcx:TyCtxt<tcx>):boolean;
    is_static():boolean;
    to_string():string;
}
export interface TyCtxt<tcx> extends params.TyCtxt,search.TyCtxt<tcx>{
    hir_node_by_def_id(scope:search.LocalDefId):{tag:string;kind?:string;fn_sig():Option<search.hir.FnSig<tcx>>};
    is_suitable_region(scope:search.LocalDefId,region:search.Region<tcx>):Option<FreeRegionInfo>;
    item_name(id:params.DefId):string;
    any_free_region_meets(value:params.Ty,predicate:(region:params.Region)=>boolean):boolean;
    sess:{dcx():{create_err(err:ExplicitLifetimeRequired):Diag<tcx>}};
}
export const NiceRegionError=Methods;
export interface NiceRegionError<tcx>{
    readonly generic_param_scope:LocalDefId;
    readonly error:Option<object>;
    tcx():TyCtxt<tcx>;
    regions():Option<[Span,Region<tcx>,Region<tcx>]>;
}
`;
  const content=explicit(ctx,reg,tcx,diag);
  ctx.provide(s,"api",base+content);
  ctx.link(search);
  return ctx.relative(search);
}

function explicit(ctx:RecordIndex,reg:RecordScope,tcx:RecordScope,diag:RecordScope){
  const s=ctx.scope;
  const mut=definition(s,"ty::Mutability","enum","rustc_ast_ir");
  need(s.variant(["ty","Mutability","Mut"])?.owner===mut,"mutable reference");
  const ref=s.variant(["ty","Ref"])?.owner;
  need(ref?.id==="rustc_type_ir::ty_kind","reference type");
  signature(ref,"Ref(Region<I>,I::Ty,Mutability),");
  signature(tcx.parent?.()?.child("visit"),"pub fn any_free_region_meets(self,value:impl TypeVisitable<TyCtxt<'tcx>>,callback:impl FnMut(ty::Region<'tcx>)->bool,)->bool");
  const ir=reg.find(["IrRegion"])?.owner;
  signature(ir,"pub fn is_static(self)->bool");
  signature(ir,"pub fn is_named(self,interner:I)->bool");
  signature(tcx,"pub sess:&'tcx Session,");
  signature(diag.parent?.(),"pub fn create_err(self,err:impl Diagnostic<'a>)->Diag<'a>");
  const d=definition(s,"ExplicitLifetimeRequired","enum","rustc_trait_selection::diagnostics");
  const shape=(variant:string,ident:boolean)=>`#[diag(@@message${variant},code=@code${variant})]
        ${variant}{
            #[primary_span]
            #[label(@@label${variant})]
            span:Span,
            ${ident?"simple_ident:Ident,":""}
            named:String,
            #[suggestion(@@suggestion${variant},code=@@replacement${variant},applicability=@@applicability${variant},style=@@style${variant})]
            new_ty_span:Option<Span>,
            new_ty:Ty<'a>,
            #[help(@@help${variant})]
            link_nomicon:bool,
        },`;
  const decl=d.source().items.get("ExplicitLifetimeRequired");
  need(decl,"lifetime diagnostic");
  const attributes=read(decl.row,`#[derive(Diagnostic)] pub(crate) enum ExplicitLifetimeRequired<'a>{
    ${shape("WithIdent",true)}${shape("WithParamType",false)}
  }`);
  const metadata=(v:string)=>{
    const info:Record<string,string>={code:attributes["code"+v][0]};
    need(/^E\d{4}$/.test(info.code),"diagnostic code");
    for(const field of ["message","label","suggestion","replacement","applicability","style","help"]){
      const value=stringToken(attributes[field+v][0]);
      need(value!==undefined,"diagnostic "+field);
      info[field]=value;
    }
    return JSON.stringify(info);
  };
  return `import {Mutability} from "${ctx.link(mut)}";
import {is_named} from "${regionNames(ctx)}";
export const ty={is_named,Mutability,Ref:"Ref"} as const;
export interface Diag<tcx>{emit():void}
interface Fields {span:Span;named:string;new_ty_span:Option<Span>;new_ty:params.Ty;link_nomicon:boolean}
interface Metadata {code:string;message:string;label:string;suggestion:string;replacement:string;applicability:string;style:string;help:string}
export type ExplicitLifetimeRequired=Fields&{diagnostic:Metadata}&(
    {tag:"WithIdent";simple_ident:params.Ident}|{tag:"WithParamType";simple_ident:null}
);
const withIdent=${metadata("WithIdent")};
const withParamType=${metadata("WithParamType")};
function required<K extends string,T>(tag:K,simple_ident:T,diagnostic:Metadata,f:Fields){
    return {tag,simple_ident,diagnostic,span:f.span,named:f.named,new_ty_span:f.new_ty_span,new_ty:f.new_ty,link_nomicon:f.link_nomicon};
}
export const ExplicitLifetimeRequired={
    WithIdent(f:Fields&{simple_ident:params.Ident}):ExplicitLifetimeRequired{return required("WithIdent",f.simple_ident,withIdent,f)},
    WithParamType(f:Fields):ExplicitLifetimeRequired{return required("WithParamType",null,withParamType,f)}
};
`;
}

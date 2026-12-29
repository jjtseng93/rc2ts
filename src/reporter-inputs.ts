// Join the translated parameter folder and HIR visitors. The caller
// supplies the diagnostic context, the resolved error and interned types.
import {definition} from "./expansion-bridge";
import {read} from "./choice-head";
import {signature} from "./lint-handler";
import {stringToken} from "./record-code";
import type {RecordIndex,RecordScope} from "./record-index";
import {regionFailures} from "./region-report-inputs";
import {regionNames} from "./region-names";
import {need} from "./traversal-model";

export function reporterInputs(ctx:RecordIndex,named:boolean){
  const s=ctx.scope;
  const nice=definition(s,"NiceRegionError","struct","rustc_trait_selection::error_reporting::infer::nice_region_error");
  signature(nice,"error:Option<RegionResolutionError<'tcx>>,");
  signature(nice,"pub(super) fn regions(&self)->Option<(Span,ty::Region<'tcx>,ty::Region<'tcx>)>");
  const search=definition(s,"find_anon_type","fn",nice.id+"::find_anon_type");
  const util=nice.child("util");
  need(util&&util.find(["NiceRegionError"])?.owner===nice,"region parameter helpers");
  const methods=ctx.load(util),query=ctx.load(search);
  need(methods?.includes("export class NiceRegionError ")&&query?.includes("export function find_anon_type<"),"translated region helpers");
  for(const id of ["find_param_with_region",named?"is_self_anon":"is_return_type_anon"])
    need(methods?.includes("static "+id+"("),"missing "+id);
  const diag=definition(s,"Diag","struct","rustc_errors::diagnostic");
  signature(diag,"pub fn emit(mut self)");
  const tcx=definition(s,named?"ty::TyCtxt":"TyCtxt","struct","rustc_middle::ty::context");
  const reg=definition(s,named?"ty::Region":"Region","type","rustc_middle::ty::region");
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
${named?`    is_named(tcx:TyCtxt<tcx>):boolean;
    is_static():boolean;
    to_string():string;`:""}
}
export interface TyCtxt<tcx> extends params.TyCtxt,search.TyCtxt<tcx>{
    hir_node_by_def_id(scope:search.LocalDefId):{tag:string;kind?:string;fn_sig():Option<search.hir.FnSig<tcx>>};
    is_suitable_region(scope:search.LocalDefId,region:search.Region<tcx>):Option<FreeRegionInfo>;
${named?`    item_name(id:params.DefId):string;
    any_free_region_meets(value:params.Ty,predicate:(region:params.Region)=>boolean):boolean;
    sess:{dcx():{create_err(err:ExplicitLifetimeRequired):Diag<tcx>}}`:"    dcx():{emit_err(err:LifetimeMismatch<tcx>):ErrorGuaranteed}"};
}
export const NiceRegionError=Methods;
export interface NiceRegionError<tcx>{
    readonly generic_param_scope:LocalDefId;
    readonly error:Option<${named?"object":"Failure"}>;
    tcx():TyCtxt<tcx>;
    regions():Option<[Span,Region<tcx>,Region<tcx>]>;
}
`;
  const content=named?explicit(ctx,reg,tcx,diag):mismatch(ctx,nice,tcx,diag);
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

function mismatch(ctx:RecordIndex,nice:RecordScope,tcx:RecordScope,diag:RecordScope){
  const s=ctx.scope;
  definition(s,"AnonymousParamInfo","struct",nice.id+"::util");
  definition(s,"Ty","struct","rustc_hir::hir");
  definition(s,"LocalDefId","struct","rustc_span::def_id");
  definition(s,"ErrorGuaranteed","struct","rustc_span");
  definition(s,"Subdiagnostic","trait",diag.id);
  signature(diag,"pub trait Subdiagnostic{fn add_to_diag(self,diag:&mut Diag<'_>);}");
  signature(diag,"pub fn subdiagnostic(&mut self,subdiagnostic:impl Subdiagnostic)->&mut Self{subdiagnostic.add_to_diag(self);self}");
  signature(diag.parent?.(),"pub fn emit_err(self,err:impl Diagnostic<'a>)->ErrorGuaranteed");
  signature(tcx,"pub fn dcx(self)->DiagCtxtHandle<'tcx>{self.sess.dcx()}");
  const {origin,types}=regionFailures(ctx,nice);
  signature(origin,"ReferenceOutlivesReferent(Ty<'tcx>,Span),");
  const d=definition(s,"LifetimeMismatch","struct","rustc_trait_selection::diagnostics");
  definition(s,"LifetimeMismatchLabels","enum",d.id);
  definition(s,"AddLifetimeParamsSuggestion","struct",d.id);
  signature(d,`pub(crate) enum LifetimeMismatchLabels{
    InRet{param_span:Span,ret_span:Span,span:Span,label_var1:Option<Ident>,},
    Normal{hir_equal:bool,ty_sup:Span,ty_sub:Span,span:Span,sup:Option<Ident>,sub:Option<Ident>,},
  }`);
  signature(d,`pub(crate) struct AddLifetimeParamsSuggestion<'a>{
    pub tcx:TyCtxt<'a>,pub generic_param_scope:LocalDefId,pub sub:Region<'a>,
    pub ty_sup:&'a hir::Ty<'a>,pub ty_sub:&'a hir::Ty<'a>,pub add_note:bool,
  }`);
  signature(d,"impl Subdiagnostic for AddLifetimeParamsSuggestion<'_>{fn add_to_diag(self,diag:&mut Diag<'_>)");
  const decl=d.source().items.get("LifetimeMismatch");
  need(decl,"region mismatch diagnostic");
  const a=read(decl.row,`#[derive(Diagnostic)] #[diag(@@message,code=@code)]
    pub(crate) struct LifetimeMismatch<'a>{
      #[primary_span]pub span:Span,
      #[subdiagnostic]pub labels:LifetimeMismatchLabels,
      #[subdiagnostic]pub suggestion:AddLifetimeParamsSuggestion<'a>,
    }`);
  const message=stringToken(a.message[0]);
  need(message!==undefined&&/^E\d{4}$/.test(a.code[0]),"diagnostic message");
  return `import type {ErrorGuaranteed} from "${ctx.typeImport(s,["rustc_span","ErrorGuaranteed"],true)}";
import {RegionResolutionError,SubregionOrigin} from "${types}";
export {RegionResolutionError,SubregionOrigin,type ErrorGuaranteed};
export type Failure={kind:RegionResolutionError.ConcreteFailure;origin:{kind:SubregionOrigin}}
    |{kind:Exclude<RegionResolutionError,RegionResolutionError.ConcreteFailure>};
type HirId=Ty<never>["hir_id"];
export function eq(a:HirId,b:HirId){
    return a.owner.def_id.local_def_index===b.owner.def_id.local_def_index&&a.local_id.index()===b.local_id.index();
}
type Ident=Option<params.Ident>;
type InRet={param_span:Span;ret_span:Span;span:Span;label_var1:Ident};
type Normal={hir_equal:boolean;ty_sup:Span;ty_sub:Span;span:Span;sup:Ident;sub:Ident};
export type LifetimeMismatchLabels=({tag:"InRet"}&InRet)|({tag:"Normal"}&Normal);
function label<K extends string,P,R,V,E,S,B,U,D>(tag:K,span:Span,param_span:P,ret_span:R,label_var1:V,hir_equal:E,ty_sup:S,ty_sub:B,sup:U,sub:D){
    return {tag,span,param_span,ret_span,label_var1,hir_equal,ty_sup,ty_sub,sup,sub};
}
export const LifetimeMismatchLabels={
    InRet(x:InRet):LifetimeMismatchLabels{
        return label("InRet",x.span,x.param_span,x.ret_span,x.label_var1,null,null,null,null,null);
    },
    Normal(x:Normal):LifetimeMismatchLabels{
        return label("Normal",x.span,null,null,null,x.hir_equal,x.ty_sup,x.ty_sub,x.sup,x.sub);
    }
};
export interface AddLifetimeParamsSuggestion<T>{
    tcx:TyCtxt<T>;generic_param_scope:LocalDefId;sub:Region<T>;ty_sup:Ty<T>;ty_sub:Ty<T>;add_note:boolean;
}
type Mismatch<T>={span:Span;labels:LifetimeMismatchLabels;suggestion:AddLifetimeParamsSuggestion<T>};
export type LifetimeMismatch<T>=Mismatch<T>&{code:string;message:string};
export function LifetimeMismatch<T>(err:Mismatch<T>):LifetimeMismatch<T>{
    return {code:"${a.code[0]}",message:${JSON.stringify(message)},span:err.span,labels:err.labels,suggestion:err.suggestion};
}
export interface Diag<T>{subdiagnostic(s:AddLifetimeParamsSuggestion<T>):this}
// rustc_errors::Diag::subdiagnostic delegates to the borrowed trait
// implementation. The diagnostic context owns rendering and emission.
export const Subdiagnostic={
    add_to_diag<T>(s:AddLifetimeParamsSuggestion<T>,err:Diag<T>){err.subdiagnostic(s)}
};
`;
}

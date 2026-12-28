// A query returning the first matching parameter. Capture the iterator,
// callback, result record and all extension methods as one typed unit.
import {basename} from "node:path";
import {bind,print,read} from "./choice-head";
import {distinct,sections} from "./expansion-bridge";
import {paramInputs} from "./region-params-inputs";
import {regionFolder} from "./region-folder";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

export function regionParameters(tokens:string[],index:(()=>RecordIndex)|undefined,checked:boolean){
  if(!index||!["fold_regions","find_map","collect_referenced_late_bound_regions","liberate_late_bound_regions"].every(k=>tokens.includes(k)))return;
  const {imports,header,items,footer}=sections(tokens);
  const a=bind(imports,`
    use rustc_hir as hir;
    use rustc_hir::def_id::{DefId,LocalDefId};
    use rustc_middle::ty::{self,Binder,Region,Ty,TyCtxt,TypeFoldable,fold_regions};
    use rustc_span::Span;
    use tracing::instrument;
    use crate::error_reporting::infer::nice_region_error::@owner;`);
  if(!a)return;
  need(items.length===3,"parameter, query and methods");
  const b=read(items[0].body,`#[derive(Debug)]
pub struct @info<'tcx> {
    pub param: &'tcx hir::Param<'tcx>,
    pub param_ty: Ty<'tcx>,
    pub orig_param_ty: Ty<'tcx>,
    pub kind: ty::LateParamRegionKind,
    pub param_ty_span: Span,
    pub is_first: bool,
}`,a);
  const c=read(items[1].body,`#[instrument(skip(@tcx), level = "debug")]
pub fn @find_param_with_region<'tcx>(
    @tcx: TyCtxt<'tcx>,
    @generic_param_scope: LocalDefId,
    @anon_region: Region<'tcx>,
    @replace_region: Region<'tcx>,
) -> Option<@info<'tcx>> {
    let (@id, kind) = match @anon_region.kind() {
        ty::ReLateParam(@late_param) => (@late_param.scope, @late_param.kind),
        ty::ReEarlyParam(@ebr) => {
            let @region_def = @tcx.generics_of(@generic_param_scope).region_param(@ebr, @tcx).def_id;
            (@tcx.parent(@region_def), ty::LateParamRegionKind::Named(@region_def))
        }
        _ => return None,
    };
    let @def_id = @id.as_local()?;
    match @tcx.hir_node_by_def_id(@generic_param_scope) {
        hir::Node::Expr(&hir::Expr { kind: hir::ExprKind::Closure { .. }, .. }) => {
            return None;
        }
        _ => {}
    }
    let @body = @tcx.hir_maybe_body_owned_by(@def_id)?;
    let @owner_id = @tcx.hir_body_owner(@body.id());
    let @fn_decl = @tcx.hir_fn_decl_by_hir_id(@owner_id)?;
    let @poly_fn_sig = @tcx.fn_sig(@id).instantiate_identity().skip_norm_wip();
    let @fn_sig = @tcx.liberate_late_bound_regions(@id, @poly_fn_sig);
    @body.params
        .iter()
        .take(if @fn_sig.c_variadic() {
            @fn_sig.inputs().len()
        } else {
            assert_eq!(@fn_sig.inputs().len(), @body.params.len());
            @body.params.len()
        })
        .enumerate()
        .find_map(|(@index, param)| {
            let ty = @fn_sig.inputs()[@index];
            let mut @found_anon_region = false;
            let @new_param_ty = fold_regions(@tcx, ty, |@r, _| {
                if @r == @anon_region {
                    @found_anon_region = true;
                    @replace_region
                } else {
                    @r
                }
            });
            @found_anon_region.then(|| {
                let @ty_hir_id = @fn_decl.inputs[@index].hir_id;
                let param_ty_span = @tcx.hir_span(@ty_hir_id);
                let is_first = @index == 0;
                @info {
                    param,
                    param_ty: @new_param_ty,
                    orig_param_ty: ty,
                    param_ty_span,
                    kind,
                    is_first,
                }
            })
        })
}`,b);
  const d=read(items[2].body,`impl<'a, 'tcx> @owner<'a, 'tcx> {
    pub(super) fn @find_param_with_region(
        &self,
        @anon_region: Region<'tcx>,
        @replace_region: Region<'tcx>,
    ) -> Option<@info<'tcx>> {
        @find_param_with_region(self.tcx(), self.generic_param_scope, @anon_region, @replace_region)
    }
    pub(super) fn @is_return_type_anon(
        &self,
        @scope_def_id: LocalDefId,
        @region_def_id: DefId,
        @hir_sig: &hir::FnSig<'_>,
    ) -> Option<Span> {
        let @tcx = self.tcx();
        let @fn_ty = @tcx.type_of(@scope_def_id).instantiate_identity().skip_norm_wip();
        if let ty::FnDef(_, _) = @fn_ty.kind() {
            let @ret_ty = @fn_ty.fn_sig(@tcx).output();
            let @span = @hir_sig.decl.output.span();
            let @future_output = if @hir_sig.header.is_async() {
                @ret_ty.map_bound(|ty| @tcx.get_impl_future_output_ty(ty)).transpose()
            } else {
                None
            };
            return match @future_output {
                Some(output) if self.@includes_region(output, @region_def_id) => Some(@span),
                None if self.@includes_region(@ret_ty, @region_def_id) => Some(@span),
                _ => None,
            };
        }
        None
    }
    fn @includes_region(
        &self,
        ty: Binder<'tcx, impl TypeFoldable<TyCtxt<'tcx>>>,
        @region_def_id: DefId,
    ) -> bool {
        let @late_bound_regions = self.tcx().collect_referenced_late_bound_regions(ty);
        #[allow(rustc::potential_query_instability)]
        @late_bound_regions.iter().any(|@r| match *@r {
            ty::BoundRegionKind::Named(def_id) => def_id == @region_def_id,
            _ => false,
        })
    }
    pub(super) fn @is_self_anon(&self, @is_first: bool, @scope_def_id: LocalDefId) -> bool {
        @is_first
            && self
                .tcx()
                .opt_associated_item(@scope_def_id.to_def_id())
                .is_some_and(|i| i.is_method())
    }
}`,c);
  const ctx=index(),base=basename(ctx.scope.file,".rs");
  const {folder,inputs}=regionFolder(ctx,checked);
  paramInputs(ctx,d.owner[0],inputs);
  const names=["tcx","generic_param_scope","anon_region","replace_region","id","late_param","ebr","region_def","def_id",
    "body","owner_id","fn_decl","poly_fn_sig","fn_sig","index","found_anon_region","new_param_ty","r","ty_hir_id"];
  distinct([...names.map(k=>d[k][0]),"node","kind","source","param","param_ty_span","is_first","take","ty","hir","Some","None","iter","fold_regions"]);
  distinct(["tcx","scope_def_id","region_def_id","hir_sig","fn_ty","ret_ty","span","future_output"].map(k=>d[k][0]).concat(["ty","self","None","Some"]));
  distinct([d.owner[0],d.info[0],d.find_param_with_region[0],"ty","hir","iter","fold_regions","Some","None"]);
  distinct([d.is_self_anon[0],d.is_return_type_anon[0],d.includes_region[0],d.find_param_with_region[0]]);
  distinct([d.late_bound_regions[0],d.region_def_id[0],d.r[0],"self","ty"]);
  return [...header,
    ...items[0].docs,...items[0].comments,`import { hir, DefId, LocalDefId, ty, Binder, Region, Ty, TyCtxt, TypeFoldable, Span, ${d.owner[0]} as Receiver, Option, None, Some, bool, assert_eq, iter } from "./${base}.api"
import { fold_regions } from "${folder}"`,print(d,`
export interface @info {
    param:hir.Param
    param_ty:Ty
    orig_param_ty:Ty
    kind:ty.LateParamRegionKind
    param_ty_span:Span
    is_first:bool
}`),
    ...items[1].docs,...items[1].comments,print(d,`export function @find_param_with_region(
    @tcx:TyCtxt, @generic_param_scope:LocalDefId, @anon_region:Region, @replace_region:Region,
):Option<@info>{
    let @id:DefId,kind:ty.LateParamRegionKind
    let source=@anon_region.kind()
    if(source.tag===ty.ReLateParam){
        let @late_param=source.late
        @id=@late_param.scope
        kind=@late_param.kind
    }else if(source.tag===ty.ReEarlyParam){
        let @ebr=source.early
        let @region_def=@tcx.generics_of(@generic_param_scope).region_param(@ebr,@tcx).def_id
        @id=@tcx.parent(@region_def)
        kind=ty.LateParamRegionKind.Named(@region_def)
    }else return None
    let @def_id=@id.as_local()
    if(@def_id===None)return None
    let node=@tcx.hir_node_by_def_id(@generic_param_scope)
    if(node.tag===hir.Node.Expr&&node.kind===hir.ExprKind.Closure)return None
    let @body=@tcx.hir_maybe_body_owned_by(@def_id)
    if(@body===None)return None
    let @owner_id=@tcx.hir_body_owner(@body.id())
    let @fn_decl=@tcx.hir_fn_decl_by_hir_id(@owner_id)
    if(@fn_decl===None)return None
    let @poly_fn_sig=@tcx.fn_sig(@id).instantiate_identity().skip_norm_wip()
    let @fn_sig=@tcx.liberate_late_bound_regions(@id,@poly_fn_sig)
    return iter(@body.params).take(@fn_sig.c_variadic()?@fn_sig.inputs().length:(
        assert_eq(@fn_sig.inputs().length,@body.params.length),@body.params.length
    )).enumerate().find_map((@index,param)=>{
        let ty=@fn_sig.inputs().at(@index)
        if(!ty)throw RangeError("type index out of bounds")
        let @found_anon_region=false
        let @new_param_ty=fold_regions(@tcx,ty,(@r,_)=>{
            if(@r===@anon_region){
                @found_anon_region=true
                return @replace_region
            }else return @r
        })
        if(@found_anon_region){
            if(@index>=@fn_decl.inputs.length)throw RangeError("parameter index out of bounds")
            let @ty_hir_id=@fn_decl.inputs[@index].hir_id
            let param_ty_span=@tcx.hir_span(@ty_hir_id)
            let is_first=@index===0
            return Some({param,param_ty:@new_param_ty,orig_param_ty:ty,param_ty_span,kind,is_first})
        }
        return None
    })
}`),
    ...items[2].docs,...items[2].comments,print(d,`export class @owner {
    static @find_param_with_region(self:Receiver,@anon_region:Region,@replace_region:Region):Option<@info>{
        return @find_param_with_region(self.tcx(),self.generic_param_scope,@anon_region,@replace_region)
    }
    static @is_return_type_anon(self:Receiver,@scope_def_id:LocalDefId,@region_def_id:DefId,@hir_sig:hir.FnSig):Option<Span>{
        let @tcx=self.tcx()
        let @fn_ty=@tcx.type_of(@scope_def_id).instantiate_identity().skip_norm_wip()
        if(@fn_ty.kind().tag===ty.FnDef){
            let @ret_ty=@fn_ty.fn_sig(@tcx).output()
            let @span=@hir_sig.decl.output.span()
            let @future_output=@hir_sig.header.is_async()?@ret_ty.map_bound((ty)=>@tcx.get_impl_future_output_ty(ty)).transpose():None
            return @owner.@includes_region(self,@future_output??@ret_ty,@region_def_id)?Some(@span):None
        }
        return None
    }
    private static @includes_region<T extends TypeFoldable<TyCtxt,T>>(self:Receiver,ty:Binder<T>,@region_def_id:DefId):bool{
        let @late_bound_regions=self.tcx().collect_referenced_late_bound_regions(ty)
        return @late_bound_regions.some(@r=>@r.tag==="Named"&&@r.def_id!==null&&@r.def_id.index===@region_def_id.index&&@r.def_id.krate===@region_def_id.krate)
    }
    static @is_self_anon(self:Receiver,@is_first:bool,@scope_def_id:LocalDefId):bool{
        return @is_first&&self.tcx().opt_associated_item(@scope_def_id.to_def_id())?.is_method()===true
    }
}`),
    ...footer,""].join("\n");
}

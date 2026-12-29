import {read} from "./choice-head";
import {coherenceInputs} from "./coherence-inputs";
import {diagnosticArguments} from "./nested-diagnostics";
import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {selected,cases} from "./rejection-patterns";
import {need} from "./traversal-model";
import {patterns} from "./type-patterns";
import type {ResolveUse} from "./use";
import {visitorSource} from "./visitor-source";

function grammar(t:Row){
  const a=read(t,`pub(crate) fn @collect(
    tcx: TyCtxt<'_>,
    (): (),
) -> (&'_ CrateInherentImpls, Result<(), ErrorGuaranteed>) {
    let mut collect = @Collector { tcx, impls_map: Default::default() };
    let mut res = Ok(());
    for id in tcx.hir_free_items() {
        res = res.and(collect.@item(id));
    }
    (tcx.arena.alloc(collect.impls_map), res)
}
pub(crate) fn @validity(
    tcx: TyCtxt<'_>,
    (): (),
) -> Result<(), ErrorGuaranteed> {
    tcx.crate_inherent_impls(()).1
}
pub(crate) fn @incoherent(tcx: TyCtxt<'_>, simp: SimplifiedType) -> &[DefId] {
    let (crate_map, _) = tcx.crate_inherent_impls(());
    tcx.arena.alloc_from_iter(
        crate_map.incoherent_impls.get(&simp).unwrap_or(&Vec::new()).iter().map(|d| d.to_def_id()),
    )
}
pub(crate) fn @inherent(tcx: TyCtxt<'_>, ty_def_id: LocalDefId) -> &[DefId] {
    let (crate_map, _) = tcx.crate_inherent_impls(());
    match crate_map.inherent_impls.get(&ty_def_id) {
        Some(v) => &v[..],
        None => &[],
    }
}
struct @Collector<'tcx> {
    tcx: TyCtxt<'tcx>,
    impls_map: CrateInherentImpls,
}
impl<'tcx> @Collector<'tcx> {
    fn @by_id(
        &mut self,
        impl_def_id: LocalDefId,
        self_ty: Ty<'tcx>,
        ty_def_id: DefId,
    ) -> Result<(), ErrorGuaranteed> {
        if let Some(ty_def_id) = ty_def_id.as_local() {
            let vec = self.impls_map.inherent_impls.entry(ty_def_id).or_default();
            vec.push(impl_def_id.to_def_id());
            return Ok(());
        }
        if self.tcx.features().rustc_attrs() {
            if !find_attr!(self.tcx, ty_def_id, RustcHasIncoherentInherentImpls) {
                let impl_span = self.tcx.def_span(impl_def_id);
                return Err(self
                    .tcx
                    .dcx()
                    .emit_err(diagnostics::InherentTyOutside { span: impl_span }));
            }
            let items = self.tcx.associated_item_def_ids(impl_def_id);
            for &impl_item in items {
                if !find_attr!(self.tcx, impl_item, RustcAllowIncoherentImpl(_)) {
                    let impl_span = self.tcx.def_span(impl_def_id);
                    return Err(self.tcx.dcx().emit_err(diagnostics::InherentTyOutsideRelevant {
                        span: impl_span,
                        help_span: self.tcx.def_span(impl_item),
                    }));
                }
            }
            if let Some(simp) = simplify_type(self.tcx, self_ty, TreatParams::InstantiateWithInfer)
            {
                self.impls_map.incoherent_impls.entry(simp).or_default().push(impl_def_id);
            } else {
                bug!("unexpected self type: {:?}", self_ty);
            }
            Ok(())
        } else {
            let impl_span = self.tcx.def_span(impl_def_id);
            let mut err = diagnostics::InherentTyOutsideNew { span: impl_span, note: None };
            if let hir::TyKind::Path(rustc_hir::QPath::Resolved(_, path)) =
                self.tcx.hir_node_by_def_id(impl_def_id).expect_item().expect_impl().self_ty.kind
                && let rustc_hir::def::Res::Def(DefKind::TyAlias, def_id) = path.res
            {
                let ty_name = self.tcx.def_path_str(def_id);
                let alias_ty_name = self.tcx.type_of(def_id).skip_binder().to_string();
                err.note = Some(diagnostics::InherentTyOutsideNewAliasNote {
                    span: self.tcx.def_span(def_id),
                    ty_name,
                    alias_ty_name,
                });
            }
            Err(self.tcx.dcx().emit_err(err))
        }
    }
    fn @primitive(
        &mut self,
        impl_def_id: LocalDefId,
        ty: Ty<'tcx>,
    ) -> Result<(), ErrorGuaranteed> {
        let items = self.tcx.associated_item_def_ids(impl_def_id);
        if !self.tcx.hir_rustc_coherence_is_core() {
            if self.tcx.features().rustc_attrs() {
                for &impl_item in items {
                    if !find_attr!(self.tcx, impl_item, RustcAllowIncoherentImpl(_)) {
                        let span = self.tcx.def_span(impl_def_id);
                        return Err(self.tcx.dcx().emit_err(
                            diagnostics::InherentTyOutsidePrimitive {
                                span,
                                help_span: self.tcx.def_span(impl_item),
                            },
                        ));
                    }
                }
            } else {
                let span = self.tcx.def_span(impl_def_id);
                let mut note = None;
                if let ty::Ref(_, subty, _) = ty.kind() {
                    note = Some(diagnostics::InherentPrimitiveTyNote { subty });
                }
                return Err(self
                    .tcx
                    .dcx()
                    .emit_err(diagnostics::InherentPrimitiveTy { span, note }));
            }
        }
        if let Some(simp) = simplify_type(self.tcx, ty, TreatParams::InstantiateWithInfer) {
            self.impls_map.incoherent_impls.entry(simp).or_default().push(impl_def_id);
        } else {
            bug!("unexpected primitive type: {:?}", ty);
        }
        Ok(())
    }
    fn @item(&mut self, id: hir::ItemId) -> Result<(), ErrorGuaranteed> {
        if !matches!(self.tcx.def_kind(id.owner_id), DefKind::Impl { of_trait: false }) {
            return Ok(());
        }
        let id = id.owner_id.def_id;
        let item_span = self.tcx.def_span(id);
        let self_ty = self.tcx.type_of(id).instantiate_identity().skip_norm_wip();
        let mut self_ty = self.tcx.peel_off_free_alias_tys(self_ty);
        while let ty::Pat(base, _) = self_ty.kind() {
            self_ty = base;
        }
        match self_ty.kind() {
            ty::Adt(def, _) => self.@by_id(id, self_ty, def.did()),
            ty::Foreign(did) => self.@by_id(id, self_ty, did),
            ty::Dynamic(data, ..) if data.principal_def_id().is_some() => {
                self.@by_id(id, self_ty, data.principal_def_id().unwrap())
            }
            ty::Dynamic(..) => {
                Err(self.tcx.dcx().emit_err(diagnostics::InherentDyn { span: item_span }))
            }
            ty::Pat(_, _) => unreachable!(),
            @@@primitives => self.@primitive(id,self_ty),
            ty::Alias(
                _,
                ty::AliasTy {
                    kind: ty::Projection { .. } | ty::Inherent { .. } | ty::Opaque { .. },
                    ..
                },
            )
            | ty::Param(_) => {
                Err(self.tcx.dcx().emit_err(diagnostics::InherentNominal { span: item_span }))
            }
            ty::FnDef(..)
            | ty::Closure(..)
            | ty::CoroutineClosure(..)
            | ty::Coroutine(..)
            | ty::CoroutineWitness(..)
            | ty::Alias(_, ty::AliasTy { kind: ty::Free { .. }, .. })
            | ty::Bound(..)
            | ty::Placeholder(_)
            | ty::Infer(_) => {
                bug!("unexpected impl self type of impl: {:?} {:?}", id, self_ty);
            }
            ty::Error(_) => Ok(()),
            ty::View(..) => unimplemented!(),
        }
    }
}`);
  return {a};
}

export function inherentQueries(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["CrateInherentImpls","simplify_type","peel_off_free_alias_tys","InherentDyn"].every(n=>tokens.includes(n)))return;
  const {a,d,emit,notes}=visitorSource(tokens,grammar);
  const ctx=resolve.recordIndex(),names=diagnosticArguments(tokens,"diagnostics");
  const {api,table,source,generic}=coherenceInputs(ctx,d,names);
  const kinds=patterns(generic);
  const primitive=selected(a.primitives,kinds);
  const others=["Adt","Foreign","Dynamic","Pat","Alias","Param","FnDef","Closure","CoroutineClosure","Coroutine","CoroutineWitness","Bound","Placeholder","Infer","Error","View"];
  need(primitive.length+others.length===kinds.size&&new Set([...primitive,...others]).size===kinds.size,"exhaustive inherent impls");
  distinct([a.collect[0],a.validity[0],a.incoherent[0],a.inherent[0],a.Collector[0],...d.uses.map(u=>u.local),
    "Result","Ok","Err","Some","None","unreachable","unimplemented","RustcHasIncoherentInherentImpls","RustcAllowIncoherentImpl"]);
  distinct([a.item[0],a.by_id[0],a.primitive[0],"tcx","impls_map","constructor"]);
  return emit`import {find_attr,hir,DefKind,DefId,LocalDefId,ty,Ty,TyCtxt,ErrorGuaranteed,bug,diagnostics,RustcHasIncoherentInherentImpls,RustcAllowIncoherentImpl,Result,Ok,Err,Some,None,unreachable,unimplemented} from "${api}"
import {CrateInherentImpls} from "${table}"
import {SimplifiedType,TreatParams,simplify_type} from "${source}"
${notes(0,"fn","collect")}export function @collect(tcx:TyCtxt):[CrateInherentImpls,Result<ErrorGuaranteed>]{
    let collect=new @Collector(tcx,new CrateInherentImpls())
    let res:Result<ErrorGuaranteed>=Ok()
    for(let id of tcx.hir_free_items()){
        res=res.and(collect.@item(id))
    }
    return [tcx.arena.alloc(collect.impls_map),res]
}
${notes(0,"fn","validity")}export function @validity(tcx:TyCtxt):Result<ErrorGuaranteed>{
    return tcx.crate_inherent_impls()[1]
}
${notes(0,"fn","incoherent")}export function @incoherent(tcx:TyCtxt,simp:SimplifiedType):readonly DefId[]{
    let [crate_map,_]=tcx.crate_inherent_impls()
    return tcx.arena.alloc_from_iter(
        (crate_map.incoherent_impls.get(simp)??[]).map(d=>d.to_def_id())
    )
}
${notes(0,"fn","inherent")}export function @inherent(tcx:TyCtxt,ty_def_id:LocalDefId):readonly DefId[]{
    let [crate_map,_]=tcx.crate_inherent_impls()
    return crate_map.inherent_impls.get(ty_def_id)??[]
}
${notes(0,"struct","Collector")}class @Collector{
    constructor(readonly tcx:TyCtxt,readonly impls_map:CrateInherentImpls){}
${notes(4,"fn","by_id")}    @by_id(impl_def_id:LocalDefId,self_ty:Ty,ty_def_id:DefId):Result<ErrorGuaranteed>{
        let self=this
        let local=ty_def_id.as_local()
        if(local!==None){
${notes(12,"let","vec","=")}            let vec=self.impls_map.inherent_impls.entry(local).or_default()
            vec.push(impl_def_id.to_def_id())
            return Ok()
        }
        if(self.tcx.features().rustc_attrs()){
            if(!find_attr(self.tcx,ty_def_id,RustcHasIncoherentInherentImpls)){
                let impl_span=self.tcx.def_span(impl_def_id.to_def_id())
                return Err(self.tcx.dcx().emit_err(diagnostics.InherentTyOutside(impl_span)))
            }
            let items=self.tcx.associated_item_def_ids(impl_def_id.to_def_id())
            for(let impl_item of items){
                if(!find_attr(self.tcx,impl_item,RustcAllowIncoherentImpl)){
                    let impl_span=self.tcx.def_span(impl_def_id.to_def_id())
                    return Err(self.tcx.dcx().emit_err(diagnostics.InherentTyOutsideRelevant(impl_span,self.tcx.def_span(impl_item))))
                }
            }
            let simp=simplify_type(self.tcx,self_ty,TreatParams.InstantiateWithInfer)
            if(simp!==None){
                self.impls_map.incoherent_impls.entry(simp).or_default().push(impl_def_id)
            }else{
                bug("unexpected self type: {:?}",self_ty.debug())
            }
            return Ok()
        }else{
            let impl_span=self.tcx.def_span(impl_def_id.to_def_id())
            let err=diagnostics.InherentTyOutsideNew(impl_span,None)
            let k=self.tcx.hir_node_by_def_id(impl_def_id).expect_item().expect_impl().self_ty.kind
            if(k.tag===hir.TyKind.Path&&k.path.tag===hir.QPath.Resolved&&k.path.path.res.tag===hir.Res.Def&&k.path.path.res.kind===DefKind.TyAlias){
                let def_id=k.path.path.res.def_id
                let ty_name=self.tcx.def_path_str(def_id)
                let alias_ty_name=self.tcx.type_of(def_id).skip_binder().to_string()
                err.fields.note=Some(diagnostics.InherentTyOutsideNewAliasNote(self.tcx.def_span(def_id),ty_name,alias_ty_name))
            }
            return Err(self.tcx.dcx().emit_err(err))
        }
    }
${notes(4,"fn","primitive")}    @primitive(impl_def_id:LocalDefId,ty:Ty):Result<ErrorGuaranteed>{
        let self=this
        let items=self.tcx.associated_item_def_ids(impl_def_id.to_def_id())
        if(!self.tcx.hir_rustc_coherence_is_core()){
            if(self.tcx.features().rustc_attrs()){
                for(let impl_item of items){
                    if(!find_attr(self.tcx,impl_item,RustcAllowIncoherentImpl)){
                        let span=self.tcx.def_span(impl_def_id.to_def_id())
                        return Err(self.tcx.dcx().emit_err(
                            diagnostics.InherentTyOutsidePrimitive(span,self.tcx.def_span(impl_item))
                        ))
                    }
                }
            }else{
                let span=self.tcx.def_span(impl_def_id.to_def_id())
                let note:ReturnType<typeof diagnostics.InherentPrimitiveTyNote>|null=None
                let t=ty.kind()
                if(t.tag==="Ref"){
                    let subty=t.ty
                    note=Some(diagnostics.InherentPrimitiveTyNote(subty))
                }
                return Err(self.tcx.dcx().emit_err(diagnostics.InherentPrimitiveTy(span,note)))
            }
        }
        let simp=simplify_type(self.tcx,ty,TreatParams.InstantiateWithInfer)
        if(simp!==None){
            self.impls_map.incoherent_impls.entry(simp).or_default().push(impl_def_id)
        }else{
            bug("unexpected primitive type: {:?}",ty.debug())
        }
        return Ok()
    }
${notes(4,"fn","item")}    @item(id:hir.ItemId):Result<ErrorGuaranteed>{
        let self=this
        let k=self.tcx.def_kind(id.owner_id.def_id.to_def_id())
        if(!(k.tag===DefKind.Impl&&k.of_trait===false)){
            return Ok()
        }
        let impl_id=id.owner_id.def_id
        let item_span=self.tcx.def_span(impl_id.to_def_id())
        let self_ty=self.tcx.type_of(impl_id.to_def_id()).instantiate_identity().skip_norm_wip()
        self_ty=self.tcx.peel_off_free_alias_tys(self_ty)
        let t:ty.TyKind<TyCtxt>
${notes(8,"while","let","ty")}        while((t=self_ty.kind()).tag===ty.Pat){
            self_ty=t.ty
        }
        t=self_ty.kind()
        switch(t.tag){
            case ty.Adt:return self.@by_id(impl_id,self_ty,t.def.did())
            case ty.Foreign:return self.@by_id(impl_id,self_ty,t.id.into())
            case ty.Dynamic:{
                let data=t.pr
                if(data.principal_def_id()!==None){
                    return self.@by_id(impl_id,self_ty,data.principal_def_id()!.into())
                }
                return Err(self.tcx.dcx().emit_err(diagnostics.InherentDyn(item_span)))
            }
            case ty.Pat:return unreachable()
            ${cases(primitive)}return self.@primitive(impl_id,self_ty)
            case ty.Alias:case ty.Param:
                if(t.tag===ty.Param||t.alias.kind.tag!=="Free"){
                    return Err(self.tcx.dcx().emit_err(diagnostics.InherentNominal(item_span)))
                }
            case ty.FnDef:case ty.Closure:case ty.CoroutineClosure:case ty.Coroutine:case ty.CoroutineWitness:case ty.Bound:case ty.Placeholder:case ty.Infer:return bug("unexpected impl self type of impl: {:?} {:?}",impl_id.debug(),self_ty.debug())
${notes(12,"ty","::","Error")}            case ty.Error:return Ok()
${notes(12,"ty","::","View")}            case ty.View:return unimplemented()
        }
    }
}`+"\n"+notes(0);
}

import {read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {representationInputs} from "./representation-query-api";
import type {ResolveUse} from "./use";
import {visitorSource} from "./visitor-source";

// A root query, a type query and a dense set of live type arguments.
// Resolve each edge through the declared query. The borrowed TyCtxt keeps
// responsibility for caching and detecting cycles across type definitions.
function grammar(t:Row){
  return {a:read(t,`pub(crate) fn @provide(@providers: &mut Providers) {
    *@providers = Providers {
        @check_representability,
        @check_representability_adt_ty,
        @params_in_repr,
        ..*@providers
    };
}

fn @check_representability(tcx: TyCtxt<'_>, @def_id: LocalDefId) {
    match tcx.def_kind(@def_id) {
        DefKind::Struct | DefKind::Union | DefKind::Enum => {
            for @variant in tcx.adt_def(@def_id).variants() {
                for @field in @variant.fields.iter() {
                    tcx.ensure_ok().@check_representability(@field.did.expect_local());
                }
            }
        }
        DefKind::Field => {
            @check_representability_ty(
                tcx,
                tcx.type_of(@def_id).instantiate_identity().skip_norm_wip(),
            );
        }
        def_kind => bug!("unexpected {def_kind:?}"),
    }
}

fn @check_representability_ty<'tcx>(tcx: TyCtxt<'tcx>, ty: Ty<'tcx>) {
    match ty.kind() {


        ty::Adt(..) => {
            tcx.ensure_ok().@check_representability_adt_ty(ty);
        }

        ty::Array(ty, _) => {
            @check_representability_ty(tcx, ty);
        }
        ty::Tuple(tys) => {
            for ty in tys {
                @check_representability_ty(tcx, ty);
            }
        }
        _ => {}
    }
}
















fn @check_representability_adt_ty<'tcx>(tcx: TyCtxt<'tcx>, ty: Ty<'tcx>) {
    let ty::Adt(@adt, args) = ty.kind() else { bug!("expected adt") };
    if let Some(@def_id) = @adt.did().as_local() {
        tcx.ensure_ok().@check_representability(@def_id);
    }


    let @params_in_repr = tcx.@params_in_repr(@adt.did());
    for (i, @arg) in args.iter().enumerate() {
        if let ty::GenericArgKind::Type(ty) = @arg.kind() {
            if @params_in_repr.contains(i as u32) {
                @check_representability_ty(tcx, ty);
            }
        }
    }
}

fn @params_in_repr(tcx: TyCtxt<'_>, @def_id: LocalDefId) -> DenseBitSet<u32> {
    let adt_def = tcx.adt_def(@def_id);
    let generics = tcx.generics_of(@def_id);
    let mut @params_in_repr = DenseBitSet::new_empty(generics.own_params.len());
    for @variant in adt_def.variants() {
        for @field in @variant.fields.iter() {
            @params_in_repr_ty(
                tcx,
                tcx.type_of(@field.did).instantiate_identity().skip_norm_wip(),
                &mut @params_in_repr,
            );
        }
    }
    @params_in_repr
}

fn @params_in_repr_ty<'tcx>(tcx: TyCtxt<'tcx>, ty: Ty<'tcx>, @params_in_repr: &mut DenseBitSet<u32>) {
    match ty.kind() {
        ty::Adt(@adt, args) => {
            let @inner_params_in_repr = tcx.@params_in_repr(@adt.did());
            for (i, @arg) in args.iter().enumerate() {
                if let ty::GenericArgKind::Type(ty) = @arg.kind() {
                    if @inner_params_in_repr.contains(i as u32) {
                        @params_in_repr_ty(tcx, ty, @params_in_repr);
                    }
                }
            }
        }
        ty::Array(ty, _) => @params_in_repr_ty(tcx, ty, @params_in_repr),
        ty::Tuple(tys) => tys.iter().for_each(|ty| @params_in_repr_ty(tcx, ty, @params_in_repr)),
        ty::Param(param) => {
            @params_in_repr.insert(param.index);
        }
        _ => {}
    }
}`)};
}

export function representationQuery(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["DenseBitSet","TyCtxt","Providers","ensure_ok","instantiate_identity","own_params","DefKind","GenericArgKind"].every(t=>tokens.includes(t)))return;
  const {a,d,notes,emit}=visitorSource(tokens,grammar),ctx=resolve.recordIndex();
  distinct([...Object.values(a).map(x=>x[0]),"ty","ty_","Ty","TyCtxt","LocalDefId","DenseBitSet","Providers","tcx","k","a","args","i","generics","adt_def","def_kind","bug","u32","constructor"]);
  const inputs=representationInputs(ctx,d,a);
  return emit`${notes(0,"use")}import {DefKind,DenseBitSet,Providers,ty,Ty,TyCtxt,bug,LocalDefId,u32} from "${inputs}"

${notes(0,"fn","provide")}export function @provide(@providers:Providers){
    @providers.@check_representability=@check_representability
    @providers.@check_representability_adt_ty=@check_representability_adt_ty
    @providers.@params_in_repr=@params_in_repr
}
${notes(0,"fn","check_representability")}function @check_representability(tcx:TyCtxt,@def_id:LocalDefId){
    const def_kind=tcx.def_kind(@def_id)
    switch(def_kind.tag){
        case DefKind.Struct:case DefKind.Union:case DefKind.Enum:{
            for(const @variant of tcx.adt_def(@def_id).variants()){
                for(const @field of @variant.fields.iter()){
                    tcx.ensure_ok().@check_representability(@field.did.expect_local());
                }
            }
            break
        }
        case DefKind.Field:{
            @check_representability_ty(
                tcx,
                tcx.type_of(@def_id).instantiate_identity().skip_norm_wip(),
            );
            break
        }
        default:bug("unexpected {:?}",def_kind.debug())
    }
}
${notes(0,"fn","check_representability_ty")}function @check_representability_ty(tcx:TyCtxt,ty_:Ty):void{
    const k=ty_.kind()
    switch(k.tag){
${notes(8,"Adt","(")}        case ty.Adt:
            tcx.ensure_ok().@check_representability_adt_ty(ty_);
            break
${notes(8,"Array","(")}        case ty.Array:
            @check_representability_ty(tcx,k.ty);
            break
        case ty.Tuple:
            for(const ty of k.tys.values){
                @check_representability_ty(tcx,ty);
            }
    }
}
${notes(0,"fn","check_representability_adt_ty")}function @check_representability_adt_ty(tcx:TyCtxt,ty_:Ty){
    const k=ty_.kind()
    if(k.tag!==ty.Adt)return bug("expected adt")
    const {adt:@adt,args}=k
    const @def_id=@adt.did().as_local()
    if(@def_id!==null){
        tcx.ensure_ok().@check_representability(@def_id);
    }
${notes(4,"let","params_in_repr")}    const @params_in_repr=tcx.@params_in_repr(@adt.did());
    for(const {i,arg:@arg} of args.iter().enumerate()){
        const a=@arg.kind()
        if(a.tag===ty.GenericArgKind.Type){
            if(@params_in_repr.contains(i as u32)){
                @check_representability_ty(tcx,a.ty);
            }
        }
    }
}
${notes(0,"fn","params_in_repr")}function @params_in_repr(tcx:TyCtxt,@def_id:LocalDefId):DenseBitSet<u32>{
    const adt_def=tcx.adt_def(@def_id);
    const generics=tcx.generics_of(@def_id);
    let @params_in_repr=DenseBitSet.new_empty<u32>(generics.own_params.len());
    for(const @variant of adt_def.variants()){
        for(const @field of @variant.fields.iter()){
            @params_in_repr_ty(
                tcx,
                tcx.type_of(@field.did).instantiate_identity().skip_norm_wip(),
                @params_in_repr,
            );
        }
    }
    return @params_in_repr
}
${notes(0,"fn","params_in_repr_ty")}function @params_in_repr_ty(tcx:TyCtxt,ty_:Ty,@params_in_repr:DenseBitSet<u32>):void{
    const k=ty_.kind()
    switch(k.tag){
        case ty.Adt:{
            const {adt:@adt,args}=k
            const @inner_params_in_repr=tcx.@params_in_repr(@adt.did());
            for(const {i,arg:@arg} of args.iter().enumerate()){
                const a=@arg.kind()
                if(a.tag===ty.GenericArgKind.Type){
                    if(@inner_params_in_repr.contains(i as u32)){
                        @params_in_repr_ty(tcx,a.ty,@params_in_repr);
                    }
                }
            }
            break
        }
        case ty.Array:return @params_in_repr_ty(tcx,k.ty,@params_in_repr)
        case ty.Tuple:return k.tys.iter().for_each(ty=>@params_in_repr_ty(tcx,ty,@params_in_repr))
        case ty.Param:{
            @params_in_repr.insert(k.param.index);
        }
    }
}
${notes(0)}`;
}

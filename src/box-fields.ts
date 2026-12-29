import {read} from "./choice-head";
import type {Row} from "./item-syntax";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {visitorSource} from "./visitor-source";
import {need} from "./traversal-model";
import {boxInputs} from "./box-inputs";

function parse(row:Row){
  const a=read(row,`
fn @build_ptr_tys<'@life>(
    tcx: TyCtxt<'@life>,
    @pointee: Ty<'@life>,
    @unique_def: ty::AdtDef<'@life>,
    @nonnull_def: ty::AdtDef<'@life>,
) -> (Ty<'@life>, Ty<'@life>, Ty<'@life>) {
    let @args = tcx.mk_args(&[@pointee.into()]);
    let @unique_ty = Ty::new_adt(tcx, @unique_def, @args);
    let @nonnull_ty = Ty::new_adt(tcx, @nonnull_def, @args);
    let @ptr_ty = Ty::new_imm_ptr(tcx, @pointee);

    (@unique_ty, @nonnull_ty, @ptr_ty)
}

struct @ElaborateBoxDerefVisitor<'@borrow, '@life> {
    tcx: TyCtxt<'@life>,
    @local_decls: &'@borrow mut LocalDecls<'@life>,
    @patch: MirPatch<'@life>,
}

impl<'@borrow, '@life> MutVisitor<'@life> for @ElaborateBoxDerefVisitor<'@borrow, '@life> {
    fn tcx(&self) -> TyCtxt<'@life> {
        self.tcx
    }

    fn visit_place(
        &mut self,
        @place: &mut Place<'@life>,
        @context: visit::PlaceContext,
        @location: Location,
    ) {
        let tcx = self.tcx;

        let @base_ty = self.@local_decls[@place.local].ty;

        if let Some(PlaceElem::Deref) = @place.projection.first()
            && let Some(@boxed_ty) = @base_ty.boxed_ty()
        {
            let @source_info = self.@local_decls[@place.local].source_info;

            let @ptr_ty = Ty::new_imm_ptr(tcx, @boxed_ty);

            let @ptr_local = self.@patch.new_temp(@ptr_ty, @source_info.span);

            let @field_place =
                Place::from(@place.local).project_to_field(FieldIdx::ZERO, &*self.@local_decls, tcx);
            self.@patch.add_assign(
                @location,
                Place::from(@ptr_local),
                Rvalue::Cast(CastKind::BoxDerefTransmute, Operand::Copy(@field_place), @ptr_ty),
            );

            @place.local = @ptr_local;
        }

        self.super_place(@place, @context, @location);
    }
}

pub(super) struct @ElaborateBoxDerefs;

impl<'@life> crate::MirPass<'@life> for @ElaborateBoxDerefs {
    fn run_pass(&self, tcx: TyCtxt<'@life>, @body: &mut Body<'@life>) {
        let Some(@def_id) = tcx.lang_items().owned_box() else { return };

        let @unique_did = tcx.adt_def(@def_id).non_enum_variant().fields[FieldIdx::ZERO].did;

        let Some(@unique_def) =
            tcx.type_of(@unique_did).instantiate_identity().skip_norm_wip().ty_adt_def()
        else {
            span_bug!(tcx.def_span(@unique_did), "expected Box to contain Unique")
        };

        let @nonnull_did = @unique_def.non_enum_variant().fields[FieldIdx::ZERO].did;

        let Some(@nonnull_def) =
            tcx.type_of(@nonnull_did).instantiate_identity().skip_norm_wip().ty_adt_def()
        else {
            span_bug!(tcx.def_span(@nonnull_did), "expected Unique to contain Nonnull")
        };

        let @patch = MirPatch::new(@body);

        let @local_decls = &mut @body.local_decls;

        let mut @visitor = @ElaborateBoxDerefVisitor { tcx, @local_decls, @patch };

        for (@block, @data) in @body.basic_blocks.as_mut_preserves_cfg().iter_enumerated_mut() {
            @visitor.visit_basic_block_data(@block, @data);
        }

        @visitor.@patch.apply(@body);

        for @debug_info in @body.var_debug_info.iter_mut() {
            if let VarDebugInfoContents::Place(@place) = &mut @debug_info.value {
                let mut @new_projections: Option<Vec<_>> = None;

                for (@base, @elem) in @place.iter_projections() {
                    let @base_ty = @base.ty(&@body.local_decls, tcx).ty;

                    if let PlaceElem::Deref = @elem
                        && let Some(@boxed_ty) = @base_ty.boxed_ty()
                    {
                        let @new_projections =
                            @new_projections.get_or_insert_with(|| @base.projection.to_vec());

                        let (@unique_ty, @nonnull_ty, @ptr_ty) =
                            @build_ptr_tys(tcx, @boxed_ty, @unique_def, @nonnull_def);

                        @new_projections.extend_from_slice(&[
                            PlaceElem::Field(FieldIdx::ZERO, @unique_ty),
                            PlaceElem::Field(FieldIdx::ZERO, @nonnull_ty),
                        ]);
                        let @pat_ty = Ty::new_pat(tcx, @ptr_ty, tcx.mk_pat(PatternKind::NotNull));
                        @new_projections.push(PlaceElem::Field(FieldIdx::ZERO, @pat_ty));
                        @new_projections.push(PlaceElem::Field(FieldIdx::ZERO, @ptr_ty));
                        @new_projections.push(PlaceElem::Deref);
                    } else if let Some(@new_projections) = @new_projections.as_mut() {
                        @new_projections.push(@elem);
                    }
                }

                if let Some(@new_projections) = @new_projections {
                    @place.projection = tcx.mk_place_elems(&@new_projections);
                }
            }
        }
    }

    fn policy(&self, @_ctx: &crate::PassCtx<'_>) -> PassPolicy {
        PassPolicy::Required
    }
}
`);
  const seen=new Set("tcx self _tcx this blocks Body Ty TyCtxt FieldIdx Place PlaceElem MutVisitor BasicBlock Location AdtDef Elem visit LocalDecls crate Rvalue Operand CastKind PassPolicy MirPatch PatternKind type_name span_bug".split(" "));
  for(const [key,[name]] of Object.entries(a)){
    if(key==="life"||key==="borrow"){need(typeName(name)===name,"lifetime");continue;}
    need(!seen.has(name)&&name===typeName(name),"overlapping MIR binding "+name);
    seen.add(name);
  }
  return {a};
}

export function boxFields(tokens:Row,get:()=>RecordIndex){
  if(!["MutVisitor","MirPatch","iter_projections","project_to_field","new_imm_ptr"].every(t=>tokens.includes(t)))return;
  const {a,d,emit,notes}=visitorSource(tokens,parse);
  const {api,patch}=boxInputs(get(),d);
  const entries=["base","elem"].map(k=>k===a[k][0]?k:k+":"+a[k][0]).join(",");
  return notes(0,"use")+emit`import {FieldIdx,MutVisitor,Ty,Place,LocalDecls,Location,visit,PlaceElem,Elem,CastKind,Rvalue,Operand,PatternKind,TyCtxt,Body,span_bug,BasicBlock,AdtDef} from "${api}";
import * as crate from ".";
import {PassPolicy} from ".";
import {MirPatch} from "${patch}";

${notes(0,"fn")}function @build_ptr_tys<@life>(tcx:TyCtxt<@life>,@pointee:Ty<@life>,@unique_def:AdtDef<@life>,@nonnull_def:AdtDef<@life>){
    let @args=tcx.mk_args([@pointee.into()]);
    let @unique_ty=Ty.new_adt(tcx,@unique_def,@args);
    let @nonnull_ty=Ty.new_adt(tcx,@nonnull_def,@args);
    let @ptr_ty=Ty.new_imm_ptr(tcx,@pointee);
    return [@unique_ty,@nonnull_ty,@ptr_ty] as const
}
${notes(0,"struct")}class @ElaborateBoxDerefVisitor<@life> extends MutVisitor<@life>{
    constructor(public _tcx:TyCtxt<@life>,public @local_decls:LocalDecls<@life>,public @patch:MirPatch<@life>){super()}
    tcx():TyCtxt<@life>{return this._tcx}
    visit_place(@place:visit.Place<@life>,@context:visit.PlaceContext,@location:Location){
        const self=this;
        let tcx=self._tcx;
${notes(8,"let","base_ty")}        let @base_ty=self.@local_decls[@place.local>>>0].ty;
        if(@place.projection[0]?.kind==="Deref"){
            let @boxed_ty=@base_ty.boxed_ty();
            if(@boxed_ty!==null){
                let @source_info=self.@local_decls[@place.local>>>0].source_info;
                let @ptr_ty=Ty.new_imm_ptr(tcx,@boxed_ty);
                let @ptr_local=self.@patch.new_temp(@ptr_ty,@source_info.span);
${notes(16,"let","field_place")}                let @field_place=Place.from<@life>(@place.local).project_to_field(FieldIdx.ZERO,self.@local_decls,tcx);
                self.@patch.add_assign(@location,Place.from(@ptr_local),
                    Rvalue.Cast(CastKind.BoxDerefTransmute,Operand.Copy(@field_place),@ptr_ty));
                @place.local=@ptr_local;
            }
        }
        self.super_place(@place,@context,@location);
    }
}
export class @ElaborateBoxDerefs<@life> extends crate.MirPass<@life,Body<@life>>{
    readonly type_name="@ElaborateBoxDerefs";
    run_pass(tcx:TyCtxt<@life>,@body:Body<@life>){
${notes(8,"let","Some","(","def_id")}        let @def_id=tcx.lang_items().owned_box();
        if(@def_id===null)return;
        let @unique_did=tcx.adt_def(@def_id).non_enum_variant().fields[FieldIdx.ZERO>>>0].did;
        let @unique_def=tcx.type_of(@unique_did).instantiate_identity().skip_norm_wip().ty_adt_def();
        if(@unique_def===null)span_bug(tcx.def_span(@unique_did),"expected Box to contain Unique");
        let @nonnull_did=@unique_def.non_enum_variant().fields[FieldIdx.ZERO>>>0].did;
        let @nonnull_def=tcx.type_of(@nonnull_did).instantiate_identity().skip_norm_wip().ty_adt_def();
        if(@nonnull_def===null)span_bug(tcx.def_span(@nonnull_did),"expected Unique to contain Nonnull");
        let @patch=MirPatch.new(@body);
        let @local_decls=@body.local_decls;
        let @visitor=new @ElaborateBoxDerefVisitor(tcx,@local_decls,@patch);
        let blocks=@body.basic_blocks.as_mut_preserves_cfg();
        BasicBlock.new(blocks.length);
        let @block=0;
        for(let @data of blocks)@visitor.visit_basic_block_data(BasicBlock.new(@block++),@data);
        @visitor.@patch.apply(@body);
        for(let @debug_info of @body.var_debug_info){
            if(@debug_info.value.kind==="Place"){
                let @place=@debug_info.value.Place;
                let @new_projections:Elem<@life>[]|null=null;
                for(let {${entries}} of @place.iter_projections()){
                    let @base_ty=@base.ty(@body.local_decls,tcx).ty;
                    let @boxed_ty=@elem.kind==="Deref"?@base_ty.boxed_ty():null;
                    if(@boxed_ty!==null){
${notes(24,"let","new_projections")}                        @new_projections??=@base.projection.slice();
                        let [@unique_ty,@nonnull_ty,@ptr_ty]=@build_ptr_tys(tcx,@boxed_ty,@unique_def,@nonnull_def);
                        @new_projections.push(PlaceElem.Field(FieldIdx.ZERO,@unique_ty),
                            PlaceElem.Field(FieldIdx.ZERO,@nonnull_ty));
${notes(24,"let","pat_ty")}                        let @pat_ty=Ty.new_pat(tcx,@ptr_ty,tcx.mk_pat(PatternKind.NotNull));
                        @new_projections.push(PlaceElem.Field(FieldIdx.ZERO,@pat_ty));
                        @new_projections.push(PlaceElem.Field(FieldIdx.ZERO,@ptr_ty));
                        @new_projections.push(PlaceElem.Deref);
${notes(20,"else","if","let","Some")}                    }else if(@new_projections!==null){
                        @new_projections.push(@elem);
                    }
                }
${notes(16,"if","let","Some","(","new_projections",")","=","new_projections","{")}                if(@new_projections!==null){
                    @place.projection=tcx.mk_place_elems(@new_projections);
                }
            }
        }
    }
    policy(@_ctx:crate.PassCtx<unknown>):PassPolicy{
${notes(8,"PassPolicy","::","Required")}        return PassPolicy.Required
    }
}
`+notes(0);
}

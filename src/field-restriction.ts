import {read} from "./choice-head";
import type {Row} from "./item-syntax";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {visitorSource} from "./visitor-source";
import {need} from "./traversal-model";
import {fieldInputs} from "./field-inputs";

// Match the entire immutable visit, including the outer optional constructor,
// both branches of active_field and the recursive super_* calls.
function parse(row:Row){
  const a=read(row,`
pub(super) struct @CheckMutRestriction;

impl<'tcx> crate::MirLint<'tcx> for @CheckMutRestriction {
    fn run_lint(&self, tcx: TyCtxt<'tcx>, body: &Body<'tcx>) {
        if body.tainted_by_errors.is_some() {
            return;
        }
        let mut @checker = @MutRestrictionChecker { body, tcx, mutating_span: body.span };
        @checker.visit_body(body);
    }
}

struct @MutRestrictionChecker<'a, 'tcx> {
    body: &'a Body<'tcx>,
    tcx: TyCtxt<'tcx>,
    mutating_span: Span,
}

impl<'tcx> Visitor<'tcx> for @MutRestrictionChecker<'_, 'tcx> {
    fn visit_terminator(&mut self, @terminator: &Terminator<'tcx>, @location: Location) {
        self.mutating_span = @terminator.source_info.span;
        self.super_terminator(@terminator, @location);
    }

    fn visit_statement(&mut self, @statement: &Statement<'tcx>, @location: Location) {
        self.mutating_span = @statement.source_info.span;
        self.super_statement(@statement, @location);
    }


    fn visit_const_operand(&mut self, @constant: &ConstOperand<'tcx>, @location: Location) {
        if let ty::FnDef(def_id, _) = @constant.const_.ty().kind()
            && let DefKind::Ctor(@ctor_of, _) = self.tcx.def_kind(def_id)
        {
            let @body_did = self.body.source.instance.def_id();
            let @adt_did = match @ctor_of {
                CtorOf::Struct => self.tcx.parent(def_id),
                CtorOf::Variant => self.tcx.parent(self.tcx.parent(def_id)),
            };
            let @adt = self.tcx.adt_def(@adt_did);
            let @variant = match @ctor_of {
                CtorOf::Struct => @adt.non_enum_variant(),
                CtorOf::Variant => @adt.variant_with_ctor_id(def_id),
            };

            let @mut_restriction =
                @variant.fields.iter().fold(ty::RestrictionKind::Unrestricted, |@acc, @field| {
                    @acc.stricter_of(@field.mut_restriction, self.tcx)
                });
            if !@mut_restriction.is_allowed_in(@body_did, self.tcx) {
                self.tcx.dcx().emit_err(diagnostics::@ConstructionOfTyWithMutRestrictedField {
                    construction_span: @constant.span,
                    restriction_span: @mut_restriction.expect_span(),
                    name: @variant.name,
                    descr: @adt.variant_descr(),
                    restriction_path: @mut_restriction.restriction_path(self.tcx),
                });
            }
        }

        self.super_const_operand(@constant, @location);
    }

    fn visit_place(&mut self, @place: &Place<'tcx>, @context: PlaceContext, @location: Location) {
        if @context.is_mutating_use() {
            let @body_did = self.body.source.instance.def_id();

            for (@place_base, @elem) in @place.iter_projections() {



                let ProjectionElem::Field(@field_idx, @_field_ty) = @elem else {
                    continue;
                };

                let @base_ty = @place_base.ty(self.body, self.tcx);







                let ty::Adt(@adt_def, @_args) = @base_ty.ty.kind() else {
                    continue;
                };

                let @variant_def = if let Some(@idx) = @base_ty.variant_index {
                    assert!(@adt_def.is_enum());
                    @adt_def.variant(@idx)
                } else {
                    @adt_def.non_enum_variant()
                };

                let @field_def: &ty::FieldDef = &@variant_def.fields[@field_idx];
                let @mut_restriction = @field_def.mut_restriction;

                if !@mut_restriction.is_allowed_in(@body_did, self.tcx) {
                    self.tcx.dcx().emit_err(diagnostics::@MutOfRestrictedField {
                        mut_span: self.mutating_span,
                        restriction_span: @mut_restriction.expect_span(),
                        name: @field_def.name,
                        restriction_path: @mut_restriction.restriction_path(self.tcx),
                    });
                }
            }
        }

        self.super_place(@place, @context, @location);
    }

    fn visit_rvalue(&mut self, @rvalue: &Rvalue<'tcx>, @location: Location) {
        if let Rvalue::Aggregate(@aggr, _) = @rvalue
            && let AggregateKind::Adt(@adt_did, @variant_idx, @_args, @_user_ty, @active_field) = &**@aggr
        {
            let @body_did = self.body.source.instance.def_id();
            let @adt = self.tcx.adt_def(*@adt_did);
            let @variant = &@adt.variants()[*@variant_idx];

            if let Some(@field_idx) = @active_field {

                let @field_def = &@variant.fields[*@field_idx];
                let @mut_restriction = @field_def.mut_restriction;
                if !@mut_restriction.is_allowed_in(@body_did, self.tcx) {
                    self.tcx.dcx().emit_err(diagnostics::@ConstructionOfTyWithMutRestrictedField {
                        construction_span: self.mutating_span,
                        restriction_span: @mut_restriction.expect_span(),
                        name: @variant.name,
                        descr: @adt.variant_descr(),
                        restriction_path: @mut_restriction.restriction_path(self.tcx),
                    });
                }
            } else {

                let @mut_restriction =
                    @variant.fields.iter().fold(ty::RestrictionKind::Unrestricted, |@acc, @field| {
                        @acc.stricter_of(@field.mut_restriction, self.tcx)
                    });
                if !@mut_restriction.is_allowed_in(@body_did, self.tcx) {
                    self.tcx.dcx().emit_err(diagnostics::@ConstructionOfTyWithMutRestrictedField {
                        construction_span: self.mutating_span,
                        restriction_span: @mut_restriction.expect_span(),
                        name: @variant.name,
                        descr: @adt.variant_descr(),
                        restriction_path: @mut_restriction.restriction_path(self.tcx),
                    });
                }
            }
        }

        self.super_rvalue(@rvalue, @location);
    }
}
`);
  const seen=new Set("self tcx body def_id kind ty def fields PlaceContext Visitor Span diagnostics".split(" "));
  for(const [name] of Object.values(a)){
    need(typeName(name)===name&&!seen.has(name),"invalid local or capture "+name);
    seen.add(name);
  }
  return {a};
}

export function fieldRestriction(tokens:Row,get:()=>RecordIndex){
  if(!["RestrictionKind","Visitor","visit_const_operand","visit_place","stricter_of"].every(t=>tokens.includes(t)))return;
  const {d,a,emit,notes}=visitorSource(tokens,parse);
  const {api,base}=fieldInputs(get(),d,a);
  return notes(0,"use")+emit`import {CtorOf,DefKind,PlaceContext,Visitor,Terminator,Statement,ConstOperand,Place,Rvalue,AggregateKind,Location,Body,ty,TyCtxt,Span,diagnostics,is_mutating_use,assert} from "${api}";
import * as crate from "${base}";
export class @CheckMutRestriction<tcx> extends crate.MirLint<TyCtxt<tcx>,Body<tcx>> {
    readonly type_name="@CheckMutRestriction";
    run_lint(tcx:TyCtxt<tcx>,body:Body<tcx>){
        if(body.tainted_by_errors!==null)return;
        let @checker=new @MutRestrictionChecker(body,tcx,body.span);
        @checker.visit_body(body);
    }
}
class @MutRestrictionChecker<tcx> extends Visitor<tcx>{
    constructor(readonly body:Body<tcx>,readonly tcx:TyCtxt<tcx>,public mutating_span:Span){super();}
    visit_terminator(@terminator:Terminator<tcx>,@location:Location){
        let self=this;
        self.mutating_span=@terminator.source_info.span;
        self.super_terminator(@terminator,@location);
    }
    visit_statement(@statement:Statement<tcx>,@location:Location){
        let self=this;
        self.mutating_span=@statement.source_info.span;
        self.super_statement(@statement,@location);
    }
${notes(4,"fn","visit_const_operand")}    visit_const_operand(@constant:ConstOperand<tcx>,@location:Location){
        let self=this,tcx=this.tcx,body=this.body;
        if(typeof @constant!=="object"||@constant===null||!("span" in @constant))throw TypeError("constant");
        let kind=@constant.const_.ty().kind();
        if("FnDef" in kind&&kind.tag===ty.FnDef){
            let [def_id]=kind.FnDef;
            let def=tcx.def_kind(def_id);
            if(def.tag===DefKind.Ctor){
                let [@ctor_of]=def.Ctor;
                let @body_did=body.source.instance.def_id();
                let @adt_did=@ctor_of===CtorOf.Struct?tcx.parent(def_id):tcx.parent(tcx.parent(def_id));
                let @adt=tcx.adt_def(@adt_did);
                let @variant=@ctor_of===CtorOf.Struct?@adt.non_enum_variant():@adt.variant_with_ctor_id(def_id);
                let @mut_restriction=ty.RestrictionKind.Unrestricted;
                for(let @field of @variant.fields){
                    let @acc=@mut_restriction;
                    @mut_restriction=@acc.stricter_of(@field.mut_restriction,tcx);
                }
                if(!@mut_restriction.is_allowed_in(@body_did,tcx)){
                    tcx.dcx().emit_err(diagnostics.@ConstructionOfTyWithMutRestrictedField({
                        construction_span:@constant.span,
                        restriction_span:@mut_restriction.expect_span(),
                        name:@variant.name,
                        descr:@adt.variant_descr(),
                        restriction_path:@mut_restriction.restriction_path(tcx),
                    }));
                }
            }
        }
        self.super_const_operand(@constant,@location);
    }
    visit_place(@place:Place<tcx>,@context:PlaceContext,@location:Location){
        let self=this,tcx=this.tcx,body=this.body;
        if(is_mutating_use(@context)){
            let @body_did=body.source.instance.def_id();
            for(let [@place_base,@elem] of @place.iter_projections()){
${notes(16,"let","ProjectionElem")}                if(@elem.kind!=="Field")continue;
                let [@field_idx,@_field_ty]=@elem.Field;
                let @base_ty=@place_base.ty(body,tcx);
${notes(16,"let","ty")}                let kind=@base_ty.ty.kind();
                if(!("Adt" in kind)||kind.tag!==ty.Adt)continue;
                let [@adt_def,@_args]=kind.Adt;
                let @idx=@base_ty.variant_index;
                let @variant_def;
                if(@idx!==null){
                    assert(@adt_def.is_enum());
                    @variant_def=@adt_def.variant(@idx);
                }else @variant_def=@adt_def.non_enum_variant();
                if(typeof @field_idx!=="number")throw TypeError("field index");
                let @field_def:ty.FieldDef=@variant_def.fields[@field_idx];
                let @mut_restriction=@field_def.mut_restriction;
                if(!@mut_restriction.is_allowed_in(@body_did,tcx)){
                    tcx.dcx().emit_err(diagnostics.@MutOfRestrictedField({
                        mut_span:self.mutating_span,
                        restriction_span:@mut_restriction.expect_span(),
                        name:@field_def.name,
                        restriction_path:@mut_restriction.restriction_path(tcx),
                    }));
                }
            }
        }
        self.super_place(@place,@context,@location);
    }
    visit_rvalue(@rvalue:Rvalue<tcx>,@location:Location){
        let self=this,tcx=this.tcx,body=this.body;
        if(@rvalue.kind===Rvalue.Aggregate&&@rvalue.Aggregate[0].kind===AggregateKind.Adt){
            let [@aggr]=@rvalue.Aggregate;
            let [@adt_did,@variant_idx,@_args,@_user_ty,@active_field]=@aggr.Adt;
            let @body_did=body.source.instance.def_id();
            let @adt=tcx.adt_def(@adt_did);
            if(typeof @variant_idx!=="number")throw TypeError("variant index");
            let @variant=@adt.variants()[@variant_idx];
            let @field_idx=@active_field;
            if(@field_idx!==null){
${notes(16,"let","field_def")}                if(typeof @field_idx!=="number")throw TypeError("field index");
                let @field_def=@variant.fields[@field_idx];
                let @mut_restriction=@field_def.mut_restriction;
                if(!@mut_restriction.is_allowed_in(@body_did,tcx)){
                    tcx.dcx().emit_err(diagnostics.@ConstructionOfTyWithMutRestrictedField({
                        construction_span:self.mutating_span,
                        restriction_span:@mut_restriction.expect_span(),
                        name:@variant.name,
                        descr:@adt.variant_descr(),
                        restriction_path:@mut_restriction.restriction_path(tcx),
                    }));
                }
            }else{
${notes(16,"let","mut_restriction")}                let @mut_restriction=ty.RestrictionKind.Unrestricted;
                for(let @field of @variant.fields){
                    let @acc=@mut_restriction;
                    @mut_restriction=@acc.stricter_of(@field.mut_restriction,tcx);
                }
                if(!@mut_restriction.is_allowed_in(@body_did,tcx)){
                    tcx.dcx().emit_err(diagnostics.@ConstructionOfTyWithMutRestrictedField({
                        construction_span:self.mutating_span,
                        restriction_span:@mut_restriction.expect_span(),
                        name:@variant.name,
                        descr:@adt.variant_descr(),
                        restriction_path:@mut_restriction.restriction_path(tcx),
                    }));
                }
            }
        }
        self.super_rvalue(@rvalue,@location);
    }
}
`+notes(0);
}

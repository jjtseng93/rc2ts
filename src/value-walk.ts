import {inside,read} from "./choice-head";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {visitorSource} from "./visitor-source";
import {verifyEvent} from "./linked-schema";
import {valueInputs} from "./value-inputs";

// The associated value type is a generic parameter. Every visit hook
// remains overridable and each recursive step uses the current receiver.
export function valueWalk(tokens:Row,get:()=>RecordIndex){
  if(!["Projectable","project_array_fields","project_downcast","unpack_dyn_trait"].every(t=>tokens.includes(t)))return;
  const {a,d,notes,emit}=visitorSource(tokens,row=>({a:read(row,`
pub trait @ValueVisitor<'tcx, M: Machine<'tcx>>: Sized {
    type V: Projectable<'tcx, M::Provenance> + From<MPlaceTy<'tcx, M::Provenance>>;
    fn ecx(&self) -> &InterpCx<'tcx, M>;
    #[inline(always)]
    fn read_discriminant(&mut self, @v: &Self::V) -> InterpResult<'tcx, VariantIdx> {
        self.ecx().read_discriminant(&@v.to_op(self.ecx())?)
    }
    #[inline(always)]
    fn @visit_value(&mut self, @v: &Self::V) -> InterpResult<'tcx> {
        self.@walk_value(@v)
    }
    #[inline(always)]
    fn @visit_union(&mut self, @_v: &Self::V, @_fields: NonZero<usize>) -> InterpResult<'tcx> {
        interp_ok(())
    }
    #[inline(always)]
    fn @visit_box(&mut self, @_box_ty: Ty<'tcx>, @_v: &Self::V) -> InterpResult<'tcx> {
        interp_ok(())
    }
    #[inline(always)]
    fn @visit_variantless(&mut self, @_v: &Self::V) -> InterpResult<'tcx> {
        interp_ok(())
    }
    #[inline(always)]
    fn @visit_field(
        &mut self,
        @_old_val: &Self::V,
        @_field: usize,
        @new_val: &Self::V,
    ) -> InterpResult<'tcx> {
        self.@visit_value(@new_val)
    }
    #[inline(always)]
    fn @visit_variant(
        &mut self,
        @_old_val: &Self::V,
        @_variant: VariantIdx,
        @new_val: &Self::V,
    ) -> InterpResult<'tcx> {
        self.@visit_value(@new_val)
    }
    fn @walk_value(&mut self, @v: &Self::V) -> InterpResult<'tcx> {
        let ty = @v.layout().ty;
        trace!@@log0;
        match ty.kind() {
            ty::Dynamic(data, _) => {
                let @op = @v.to_op(self.ecx())?;
                let @dest = @op.assert_mem_place();
                let @inner_mplace = self.ecx().unpack_dyn_trait(&@dest, data)?;
                trace!@@log1;
                return self.@visit_field(@v, 0, &@inner_mplace.into());
            }
            ty::Adt(def, ..) if def.is_box() => {
                let (@raw_ptr, @alloc) = self.ecx().project_to_ptr_in_box(@v)?;
                self.@visit_box(ty, &@raw_ptr)?;
                self.@visit_field(@v, 1, &@alloc)?;
                return interp_ok(());
            }
            ty::Param(..)
            | ty::Alias(..)
            | ty::Bound(..)
            | ty::Placeholder(..)
            | ty::Infer(..)
            | ty::Error(..) => throw_inval!(TooGeneric),
            _ => {}
        };
        match &@v.layout().fields {
            FieldsShape::Primitive => {}
            &FieldsShape::Union(fields) => {
                self.@visit_union(@v, fields)?;
            }
            FieldsShape::Arbitrary { in_memory_order, .. } => {
                for @idx in in_memory_order.iter().copied() {
                    let field = self.ecx().project_field(@v, @idx)?;
                    self.@visit_field(@v, @idx.as_usize(), &field)?;
                }
            }
            FieldsShape::Array { .. } => {
                let mut @iter = self.ecx().project_array_fields(@v)?;
                while let Some((@idx, field)) = @iter.next(self.ecx())? {
                    self.@visit_field(@v, @idx.try_into().unwrap(), &field)?;
                }
            }
        }
        match @v.layout().variants {
            Variants::Multiple { .. } => {
                let @idx = self.read_discriminant(@v)?;
                let @inner = self.ecx().project_downcast(@v, @idx)?;
                trace!@@log2;
                self.@visit_variant(@v, @idx, &@inner)?;
            }
            Variants::Single { .. } => {}
            Variants::Empty => {
                self.@visit_variantless(@v)?;
            }
        }
        interp_ok(())
    }
}
`)}));
  const ctx=get();
  for(const [key,pattern] of [
    ["log0",'"walk_value: type: {ty}"'],
    ["log1",'"walk_value: dyn object layout: {:#?}",@inner_mplace.layout'],
    ["log2",'"walk_value: variant layout: {:#?}",@inner.layout()'],
  ]){
    const args=inside(a[key],"(");
    read(args,pattern,a);
    verifyEvent(ctx.scope,"trace",args,"trace");
  }
  const api=valueInputs(ctx,d);
  return emit`import {NonZero,FieldsShape,VariantIdx,Variants,InterpResult,Ty,trace,InterpCx,Machine,Projectable,interp_ok,throw_inval,TooGeneric,usize} from "${api}";

${notes(0,"pub","trait")}export abstract class @ValueVisitor<tcx,M extends Machine<tcx>,V extends Projectable<tcx,M,V>>{
${notes(4,"fn","ecx")}    abstract ecx():InterpCx<tcx,M,V>;

${notes(4,"fn","read_discriminant")}    read_discriminant(@v:V):InterpResult<tcx,VariantIdx>{
        return this.ecx().read_discriminant(@v.to_op(this.ecx()));
    }
${notes(4,"fn","visit_value")}    @visit_value(@v:V):InterpResult<tcx>{
        return this.@walk_value(@v);
    }
${notes(4,"fn","visit_union")}    @visit_union(@_v:V,@_fields:NonZero<usize>):InterpResult<tcx>{
        return interp_ok();
    }
${notes(4,"fn","visit_box")}    @visit_box(@_box_ty:Ty<tcx>,@_v:V):InterpResult<tcx>{
        return interp_ok();
    }
${notes(4,"fn","visit_variantless")}    @visit_variantless(@_v:V):InterpResult<tcx>{
        return interp_ok();
    }
${notes(4,"fn","visit_field")}    @visit_field(@_old_val:V,@_field:usize,@new_val:V):InterpResult<tcx>{
        return this.@visit_value(@new_val);
    }
${notes(4,"fn","visit_variant")}    @visit_variant(@_old_val:V,@_variant:VariantIdx,@new_val:V):InterpResult<tcx>{
        return this.@visit_value(@new_val);
    }
${notes(4,"fn","walk_value")}    @walk_value(@v:V):InterpResult<tcx>{
        let ty=@v.layout().ty;
        trace("walk_value: type: {ty}")?.({ty});

        let kind=ty.kind();
        switch(kind.tag){
${notes(12,"ty","::","Dynamic")}            case "Dynamic":{
                let @op=@v.to_op(this.ecx());
                let @dest=@op.assert_mem_place();
                let @inner_mplace=this.ecx().unpack_dyn_trait(@dest,kind.data);
                trace("walk_value: dyn object layout: {:#?}")?.(@inner_mplace.layout);
${notes(16,"return","self",".","visit_field")}                return this.@visit_field(@v,0,@inner_mplace.into());
            }
${notes(12,"ty","::","Adt")}            case "Adt":{
                if(!kind.def.is_box())break;
${notes(16,"let","(","raw_ptr")}                let [@raw_ptr,@alloc]=this.ecx().project_to_ptr_in_box(@v);
${notes(16,"self",".","visit_box")}                this.@visit_box(ty,@raw_ptr);
${notes(16,"self",".","visit_field")}                this.@visit_field(@v,1,@alloc);
                return interp_ok();
            }
${notes(12,"ty","::","Param")}            case "Param":
            case "Alias":
            case "Bound":
            case "Placeholder":
            case "Infer":
            case "Error":return throw_inval(TooGeneric);
        }

${notes(8,"match","&","v",".","layout")}        let fields=@v.layout().fields;
        switch(fields.tag){
${notes(12,"FieldsShape","::","Primitive")}            case FieldsShape.Primitive:break;
${notes(12,"FieldsShape","::","Union")}            case FieldsShape.Union:{
                this.@visit_union(@v,fields.fields);
                break;
            }
${notes(12,"FieldsShape","::","Arbitrary")}            case FieldsShape.Arbitrary:{
                for(let @idx of fields.in_memory_order.iter().copied()){
                    let field=this.ecx().project_field(@v,@idx);
                    this.@visit_field(@v,@idx.as_usize(),field);
                }
                break;
            }
${notes(12,"FieldsShape","::","Array")}            case FieldsShape.Array:{
                let @iter=this.ecx().project_array_fields(@v);
                for(;;){
                    let item=@iter.next(this.ecx());
                    if(item===null)break;
                    let {${a.idx[0]==="idx"?"":"idx:"}@idx,field}=item;
                    this.@visit_field(@v,usize.try_into(@idx).unwrap(),field);
                }
                break;
            }
        }

${notes(8,"match","v",".","layout")}        switch(@v.layout().variants.tag){
${notes(12,"Variants","::","Multiple")}            case Variants.Multiple:{
                let @idx=this.read_discriminant(@v);
${notes(16,"let","inner")}                let @inner=this.ecx().project_downcast(@v,@idx);
                trace("walk_value: variant layout: {:#?}")?.(@inner.layout());
${notes(16,"self",".","visit_variant")}                this.@visit_variant(@v,@idx,@inner);
                break;
            }
${notes(12,"Variants","::","Single")}            case Variants.Single:break;
${notes(12,"Variants","::","Empty")}            case Variants.Empty:{
                this.@visit_variantless(@v);
                break;
            }
        }
        return interp_ok();
    }
}
`+notes(0);
}

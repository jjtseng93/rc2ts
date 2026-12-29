import {read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {invariantInputs} from "./invariant-inputs";
import type {ResolveUse} from "./use";
import {visitorSource} from "./visitor-source";

import {stringToken} from "./record-code";
import {need} from "./traversal-model";

// Match the order of ABI cases, including an iterator consumed lazily
// (at most three nonzero fields). Check formatting slots independently
// so changing a diagnostic translation does not change the predicate.
function grammar(t:Row){
  return {a:read(t,`pub(super) fn @layout_sanity_check<'tcx>(cx: &LayoutCx<'tcx>, layout: &TyAndLayout<'tcx>) {
    let tcx = cx.tcx();
    if !layout.size.bytes().is_multiple_of(layout.align.bytes()) {
        bug!(@@msg1);
    }
    if layout.size.bytes() >= tcx.data_layout.obj_size_bound() {
        bug!(@@msg2);
    }
    if layout.has_trivial_abi() && !layout.is_1zst() {
        bug!(@@msg3)
    }
    if !cfg!(debug_assertions) {
        return;
    }
    if layout.ty.is_privately_uninhabited(tcx, cx.typing_env) {
        assert!(
            layout.is_uninhabited(),
            @@msg4,
            layout.ty
        );
    }
    if layout.is_uninhabited() && !layout.ty.has_param() {
        assert!(
            !layout.ty.is_opsem_inhabited(tcx, cx.typing_env),
            @@msg5,
            layout.ty
        );
    }
    fn @non_zst_fields<'tcx, 'a>(
        cx: &'a LayoutCx<'tcx>,
        layout: &'a TyAndLayout<'tcx>,
    ) -> impl Iterator<Item = (Size, TyAndLayout<'tcx>)> {
        (0..layout.layout.fields().count()).filter_map(|i| {
            let field = layout.field(cx, i);
            let zst = field.is_zst();
            (!zst).then(|| (layout.fields.offset(i), field))
        })
    }
    fn @skip_newtypes<'tcx>(cx: &LayoutCx<'tcx>, layout: &TyAndLayout<'tcx>) -> TyAndLayout<'tcx> {
        match layout.ty.kind() {
            ty::UnsafeBinder(@bound_ty) => {
                let ty = cx.tcx().instantiate_bound_regions_with_erased(@bound_ty.into());
                return @skip_newtypes(cx, &TyAndLayout { ty, ..*layout });
            }
            _ => {}
        }
        if matches!(layout.layout.variants(), Variants::Multiple { .. }) {
            return *layout;
        }
        let mut fields = @non_zst_fields(cx, layout);
        let Some(first) = fields.next() else {
            return *layout;
        };
        if fields.next().is_none() {
            let (offset, first) = first;
            if offset == Size::ZERO && first.layout.size() == layout.size {
                return @skip_newtypes(cx, &first);
            }
        }
        *layout
    }
    fn @check_layout_abi<'tcx>(cx: &LayoutCx<'tcx>, layout: &TyAndLayout<'tcx>) {
        let align = layout.backend_repr.scalar_platform_align(cx);
        let size = layout.backend_repr.scalar_size(cx);
        if let Some(align) = align {
            assert_eq!(
                layout.layout.align(),
                align,
                @@msg6
            );
        }
        if let Some(size) = size {
            assert_eq!(
                layout.layout.size(),
                size,
                @@msg7
            );
        }
        match layout.layout.backend_repr() {
            BackendRepr::Scalar(_) => {
                let align = align.unwrap();
                let size = size.unwrap();
                let inner = @skip_newtypes(cx, layout);
                assert!(
                    matches!(inner.layout.backend_repr(), BackendRepr::Scalar(_)),
                    @@msg8,
                    layout.ty,
                    inner.ty
                );
                match inner.layout.fields() {
                    FieldsShape::Primitive => {
                    }
                    FieldsShape::Union(..) => {
                        return;
                    }
                    FieldsShape::Arbitrary { .. } => {
                        assert!(
                            inner.ty.is_enum(),
                            @@msg9,
                            inner.ty
                        );
                        assert_eq!(
                            inner.layout.fields().count(),
                            1,
                            @@msg10,
                        );
                        let offset = inner.layout.fields().offset(0);
                        let field = inner.field(cx, 0);
                        assert_eq!(
                            offset,
                            Size::ZERO,
                            @@msg11,
                        );
                        assert_eq!(field.size, size, @@msg12,);
                        assert_eq!(
                            field.align, align,
                            @@msg13,
                        );
                        assert!(
                            matches!(field.backend_repr, BackendRepr::Scalar(_)),
                            @@msg14,
                        );
                    }
                    _ => {
                        panic!(@@msg15, inner.ty);
                    }
                }
            }
            BackendRepr::ScalarPair { a: @scalar1, b: @scalar2, b_offset } => {
                let inner = @skip_newtypes(cx, layout);
                assert!(
                    matches!(inner.layout.backend_repr(), BackendRepr::ScalarPair { .. }),
                    @@msg16,
                    layout.ty,
                    inner.ty
                );
                assert!(
                    b_offset >= @scalar1.size(cx),
                    @@msg17,
                );
                if matches!(inner.layout.variants(), Variants::Multiple { .. }) {
                    return;
                }
                match inner.layout.fields() {
                    FieldsShape::Arbitrary { .. } => {
                    }
                    FieldsShape::Union(..) => {
                        return;
                    }
                    _ => {
                        panic!(@@msg18);
                    }
                }
                let mut fields = @non_zst_fields(cx, &inner);
                let (offset1, field1) = fields.next().unwrap_or_else(|| {
                    panic!(
                        @@msg19
                    )
                });
                let (offset2, field2) = fields.next().unwrap_or_else(|| {
                    panic!(
                        @@msg20
                    )
                });
                assert_matches!(
                    fields.next(),
                    None,
                    @@msg21
                );
                let (offset1, field1, offset2, field2) = if offset1 <= offset2 {
                    (offset1, field1, offset2, field2)
                } else {
                    (offset2, field2, offset1, field1)
                };
                let @size1 = @scalar1.size(cx);
                let @align1 = @scalar1.default_align(cx);
                let @size2 = @scalar2.size(cx);
                let @align2 = @scalar2.default_align(cx);
                assert_eq!(
                    offset1,
                    Size::ZERO,
                    @@msg22,
                );
                assert_eq!(
                    field1.size, @size1,
                    @@msg23,
                );
                assert_eq!(
                    field1.align, @align1,
                    @@msg24,
                );
                assert_matches!(
                    field1.backend_repr,
                    BackendRepr::Scalar(_),
                    @@msg25,
                );
                let @field2_offset = @size1.align_to(@align2);
                assert_eq!(
                    offset2, @field2_offset,
                    @@msg26,
                );
                assert_eq!(
                    b_offset, @field2_offset,
                    @@msg27,
                );
                assert_eq!(
                    field2.size, @size2,
                    @@msg28,
                );
                assert_eq!(
                    field2.align, @align2,
                    @@msg29,
                );
                assert_matches!(
                    field2.backend_repr,
                    BackendRepr::Scalar(_),
                    @@msg30,
                );
            }
            BackendRepr::SimdVector { element, count } => {
                let align = layout.align;
                let size = layout.size;
                let @element_align = element.default_align(cx);
                let @element_size = element.size(cx);
                assert!(align >= @element_align);
                assert!(size == (@element_size * count.as_u64()).align_to(align));
            }
            BackendRepr::Memory { .. } | BackendRepr::SimdScalableVector { .. } => {} // Nothing to check.
        }
    }
    @check_layout_abi(cx, layout);
    match &layout.variants {
        Variants::Empty => {
            assert!(layout.is_uninhabited());
        }
        Variants::Single { index } => {
            if let Some(variants) = layout.ty.variant_range(tcx) {
                assert!(variants.contains(index));
            } else {
                assert!(index.as_u32() == 0);
            }
        }
        Variants::Multiple { variants, tag, tag_encoding, .. } => {
            if let TagEncoding::Niche { niche_start, untagged_variant, niche_variants } =
                tag_encoding
            {
                let @niche_size = tag.size(cx);
                assert!(*niche_start <= @niche_size.unsigned_int_max());
                for (idx, variant) in variants.iter_enumerated() {
                    if !variant.is_uninhabited() {
                        assert!(idx == *untagged_variant || niche_variants.contains(&idx));
                    }
                    assert_eq!(
                        layout.ty.discriminant_for_variant(tcx, idx).unwrap().val,
                        u128::from(idx.as_u32()),
                    );
                }
            }
            for variant in variants.iter() {
                if variant.size > layout.size {
                    bug!(
                        @@msg31,
                        layout.size.bytes(),
                        variant.size.bytes(),
                    )
                }
                if variant.size == Size::ZERO || !variant.has_fields() || variant.is_uninhabited() {
                    continue;
                }
                let @scalar_coherent = |s1: Scalar, s2: Scalar| {
                    s1.size(cx) == s2.size(cx) && s1.default_align(cx) == s2.default_align(cx)
                };
                let @abi_coherent = match (layout.backend_repr, variant.backend_repr) {
                    (BackendRepr::Scalar(s1), BackendRepr::Scalar(s2)) => @scalar_coherent(s1, s2),
                    (
                        BackendRepr::ScalarPair { a: @a1, b: @b1, b_offset: @b1_offset },
                        BackendRepr::ScalarPair { a: @a2, b: @b2, b_offset: @b2_offset },
                    ) => {
                        @scalar_coherent(@a1, @a2) && @scalar_coherent(@b1, @b2) && @b1_offset == @b2_offset
                    }
                    (BackendRepr::Memory { .. }, _) => true,
                    _ => false,
                };
                if !@abi_coherent {
                    bug!(
                        @@msg32,
                        variant
                    );
                }
            }
        }
    }
}`)};
}
export function layoutInvariants(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["BackendRepr","FieldsShape","Variants","LayoutCx","scalar_size","assert_matches"].every(t=>tokens.includes(t)))return;
  const {a,d,notes,emit}=visitorSource(tokens,grammar),ctx=resolve.recordIndex();
  distinct([...Object.keys(a).filter(k=>!k.startsWith("msg")).map(k=>a[k][0]),"tcx","layout","cx","ty","inner","first","first_","second","field","ordered",
    "fields","offset","align","size","size_","align_","zst","count","repr","ty_","kind","tag","v","a","b","s1","s2","i","idx","variant","variants",
    "tag_encoding","niche_start","niche_variants","untagged_variant","index","b_offset","offset1","offset2","field1","field2","element",
    "TyAndLayout","LayoutCx","Size","FieldsShape","BackendRepr","Variants","Scalar","Ty","Layout","TagEncoding","assert","assert_eq","bug","panic","unwrap"]);
  const formats=["{layout:#?}","{layout:#?}","{layout:#?}","{:?}","{:?}","{layout:#?}","{layout:#?}","{}|{}","{}","{inner:#?}","{inner:#?}","{inner:#?}","{inner:#?}","{inner:#?}","{}","{}|{}","{layout:?}","{inner:#?}","{inner:#?}","{inner:#?}","{inner:#?}","{inner:#?}","{inner:#?}","{inner:#?}","{inner:#?}","{inner:#?}","{inner:#?}","{inner:#?}","{inner:#?}","{inner:#?}","{}|{}|{layout:#?}","{:#?}|{layout:#?}"];
  const msg=(n:number)=>{
    const value=stringToken(a["msg"+n][0]);
    need(value!==undefined&&!/[{}]/.test(value.replace(/\{[^{}]*\}/g,""))&&
      (value.match(/\{[^{}]*\}/g)??[]).join("|")===formats[n-1],"layout formatting arguments");
    return JSON.stringify(value);
  };
  const inputs=invariantInputs(ctx,d,resolve.cfg?.has("debug_assertions")??true);
  return emit`${notes(0,"use")}import {assert_matches,BackendRepr,FieldsShape,Scalar,Size,TagEncoding,Variants,ty,TypeVisitableExt,HasTyCtxt,LayoutCx,Ty,Layout,bug,assert_ty,panic_ty,assert,assert_eq,debug_assertions,panic,unwrap} from "${inputs}"

${notes(0,"pub","(","super")}export function @layout_sanity_check(cx:LayoutCx,layout:TyAndLayout){
    const tcx=cx.tcx()
    if(layout.size.bytes()%layout.align.bytes()!==0n){
        bug(${msg(1)},layout)
    }
    if(layout.size.bytes()>=tcx.data_layout.obj_size_bound()){
        bug(${msg(2)},layout)
    }
    if(layout.has_trivial_abi()&&!layout.is_1zst()){
        bug(${msg(3)},layout)
    }
${notes(4,"if","!","cfg")}    if(!debug_assertions)return
${notes(4,"if","layout",".","ty",".","is_privately_uninhabited")}    if(layout.ty.is_privately_uninhabited(tcx,cx.typing_env)){
        assert_ty(layout.is_uninhabited(),${msg(4)},layout.ty)
    }
${notes(4,"if","layout",".","is_uninhabited")}    if(layout.is_uninhabited()&&!layout.ty.has_param()){
        assert_ty(!layout.ty.is_opsem_inhabited(tcx,cx.typing_env),${msg(5)},layout.ty)
    }
${notes(4,"fn","non_zst_fields")}    function @non_zst_fields(cx:LayoutCx,layout:TyAndLayout){
        const count=layout.layout.fields().count()
        let i=0
        return {next(){
            while(i<count){
                const field=layout.field(cx,i++)
${notes(16,"let","zst")}                const zst=field.is_zst()
                if(!zst)return {offset:layout.fields.offset(i-1),field}
            }
            return null
        }}
    }
    function @skip_newtypes(cx:LayoutCx,layout:TyAndLayout):TyAndLayout{
        const kind=layout.ty.kind()
        if(kind.tag===ty.UnsafeBinder){
            const @bound_ty=kind.value
            const ty_=cx.tcx().instantiate_bound_regions_with_erased(@bound_ty.into())
            return @skip_newtypes(cx,new TyAndLayout(ty_,layout.layout))
        }
${notes(8,"return","*","layout")}        if(layout.variants.kind===Variants.Multiple)return layout
        const fields=@non_zst_fields(cx,layout)
        const first=fields.next()
${notes(8,"return","*","layout")}        if(!first)return layout
        if(!fields.next()){
            const {offset,field:first_}=first
            if(offset.bytes()===Size.ZERO&&first_.layout.size().bytes()===layout.size.bytes()){
${notes(16,"return","skip_newtypes","(","cx",",","&","first")}                return @skip_newtypes(cx,first_)
            }
        }
${notes(8,"*","layout","}")}        return layout
    }
    function @check_layout_abi(cx:LayoutCx,layout:TyAndLayout){
${notes(8,"let","align","=","layout")}        const align=layout.backend_repr.scalar_platform_align(cx)
        const size=layout.backend_repr.scalar_size(cx)
        if(align)assert_eq(layout.layout.align().bytes(),align.bytes(),${msg(6)},layout)
        if(size)assert_eq(layout.layout.size().bytes(),size.bytes(),${msg(7)},layout)
${notes(8,"match","layout",".","layout",".","backend_repr")}        const repr=layout.layout.backend_repr()
        switch(repr.kind){
            case BackendRepr.Scalar:{
${notes(16,"let","align","=","align")}                const align_=unwrap(align),size_=unwrap(size)
${notes(16,"let","inner","=","skip_newtypes")}                const inner=@skip_newtypes(cx,layout)
                assert_ty(inner.layout.backend_repr().kind===BackendRepr.Scalar,${msg(8)},layout.ty,inner.ty)
                switch(inner.layout.fields().kind){
${notes(20,"FieldsShape","::","Primitive")}                    case FieldsShape.Primitive:break
${notes(20,"return",";")}                    case FieldsShape.Union:return
                    case FieldsShape.Arbitrary:{
${notes(24,"assert","!","(","inner",".","ty")}                        assert_ty(inner.ty.is_enum(),${msg(9)},inner.ty)
                        assert_eq(BigInt(inner.layout.fields().count()),1n,${msg(10)},inner)
                        const offset=inner.layout.fields().offset(0)
                        const field=inner.field(cx,0)
${notes(24,"assert_eq","!","(","offset")}                        assert_eq(offset.bytes(),Size.ZERO,${msg(11)},inner)
                        assert_eq(field.size.bytes(),size_.bytes(),${msg(12)},inner)
                        assert_eq(field.align.bytes(),align_.bytes(),${msg(13)},inner)
                        assert(field.backend_repr.kind===BackendRepr.Scalar,${msg(14)},inner)
                        break
                    }
                    default:panic_ty(${msg(15)},inner.ty)
                }
                break
            }
            case BackendRepr.ScalarPair:{
                const {a:@scalar1,b:@scalar2,b_offset}=repr
${notes(16,"let","inner","=","skip_newtypes")}                const inner=@skip_newtypes(cx,layout)
                assert_ty(inner.layout.backend_repr().kind===BackendRepr.ScalarPair,${msg(16)},layout.ty,inner.ty)
${notes(16,"assert","!","(","b_offset")}                assert(b_offset.bytes()>=@scalar1.size(cx).bytes(),${msg(17)},layout)
${notes(16,"return",";")}                if(inner.variants.kind===Variants.Multiple)return
                switch(inner.layout.fields().kind){
${notes(20,"FieldsShape","::","Arbitrary")}                    case FieldsShape.Arbitrary:break
${notes(20,"return",";")}                    case FieldsShape.Union:return
                    default:panic(${msg(18)},inner)
                }
                const fields=@non_zst_fields(cx,inner)
                const first=fields.next()??panic(${msg(19)},inner)
                const second=fields.next()??panic(${msg(20)},inner)
                assert_matches(fields.next(),null,${msg(21)},inner)
${notes(16,"let","(","offset1",",","field1",",","offset2")}                const ordered=first.offset.bytes()<=second.offset.bytes()
                const {offset:offset1,field:field1}=ordered?first:second
                const {offset:offset2,field:field2}=ordered?second:first
${notes(16,"let","size1")}                const @size1=@scalar1.size(cx)
                const @align1=@scalar1.default_align(cx)
                const @size2=@scalar2.size(cx)
                const @align2=@scalar2.default_align(cx)
                assert_eq(offset1.bytes(),Size.ZERO,${msg(22)},inner)
                assert_eq(field1.size.bytes(),@size1.bytes(),${msg(23)},inner)
                assert_eq(field1.align.bytes(),@align1.bytes(),${msg(24)},inner)
                assert_matches(field1.backend_repr.kind,BackendRepr.Scalar,${msg(25)},inner)
                const @field2_offset=@size1.align_to(@align2)
                assert_eq(offset2.bytes(),@field2_offset.bytes(),${msg(26)},inner)
                assert_eq(b_offset.bytes(),@field2_offset.bytes(),${msg(27)},inner)
                assert_eq(field2.size.bytes(),@size2.bytes(),${msg(28)},inner)
                assert_eq(field2.align.bytes(),@align2.bytes(),${msg(29)},inner)
                assert_matches(field2.backend_repr.kind,BackendRepr.Scalar,${msg(30)},inner)
                break
            }
            case BackendRepr.SimdVector:{
                const {element,count}=repr
                const align=layout.align
                const size=layout.size
                const @element_align=element.default_align(cx)
                const @element_size=element.size(cx)
${notes(16,"assert","!","(","align")}                assert(align.bytes()>=@element_align.bytes())
${notes(16,"assert","!","(","size")}                assert(size.bytes()===@element_size.mul(count.as_u64()).align_to(align).bytes())
                break
            }
            case BackendRepr.Memory:case BackendRepr.SimdScalableVector:break
        }
    }
${notes(4,"check_layout_abi","(","cx")}    @check_layout_abi(cx,layout)
    const v=layout.variants
    switch(v.kind){
        case Variants.Empty:{
            assert(layout.is_uninhabited())
            break
        }
        case Variants.Single:{
            const {index}=v
            const variants=layout.ty.variant_range(tcx)
            if(variants)assert(variants.contains(index))
${notes(12,"assert","!","(","index")}            else assert(index.as_u32()===0)
            break
        }
        case Variants.Multiple:{
            const {variants,tag,tag_encoding}=v
            if(tag_encoding.kind===TagEncoding.Niche){
                const {niche_start,untagged_variant,niche_variants}=tag_encoding
                const @niche_size=tag.size(cx)
                assert(niche_start<=@niche_size.unsigned_int_max())
                for(const {idx,variant} of variants.iter_enumerated()){
${notes(20,"if","!","variant")}                    if(!variant.is_uninhabited()){
                        assert(idx.as_u32()===untagged_variant.as_u32()||niche_variants.contains(idx))
                    }
${notes(20,"assert_eq","!","(","layout",".","ty",".","discriminant_for_variant")}                    assert_eq(unwrap(layout.ty.discriminant_for_variant(tcx,idx)).val,BigInt(idx.as_u32()))
                }
            }
            for(const variant of variants.iter()){
${notes(16,"if","variant",".","size",">")}                if(variant.size.bytes()>layout.size.bytes()){
                    bug(${msg(31)},layout,layout.size.bytes(),variant.size.bytes())
                }
${notes(16,"if","variant",".","size","==")}                if(variant.size.bytes()===Size.ZERO||!variant.has_fields()||variant.is_uninhabited()){
${notes(20,"continue",";")}                    continue
                }
${notes(16,"let","scalar_coherent")}                const @scalar_coherent=(s1:Scalar,s2:Scalar)=>
                    s1.size(cx).bytes()===s2.size(cx).bytes()&&s1.default_align(cx).bytes()===s2.default_align(cx).bytes()
                const a=layout.backend_repr,b=variant.backend_repr
                let @abi_coherent
                if(a.kind===BackendRepr.Scalar&&b.kind===BackendRepr.Scalar){
                    @abi_coherent=@scalar_coherent(a.value,b.value)
                }else if(a.kind===BackendRepr.ScalarPair&&b.kind===BackendRepr.ScalarPair){
                    const {a:@a1,b:@b1,b_offset:@b1_offset}=a
                    const {a:@a2,b:@b2,b_offset:@b2_offset}=b
                    @abi_coherent=@scalar_coherent(@a1,@a2)&&@scalar_coherent(@b1,@b2)&&@b1_offset.bytes()===@b2_offset.bytes()
                }else @abi_coherent=a.kind===BackendRepr.Memory
                if(!@abi_coherent){
                    bug(${msg(32)},layout,variant)
                }
            }
        }
    }
}
${notes(0)}
export class TyAndLayout {
    constructor(readonly ty:Ty,readonly layout:Layout){}
    get size(){return this.layout.size()}
    get align(){return this.layout.align()}
    get fields(){return this.layout.fields()}
    get variants(){return this.layout.variants()}
    get backend_repr(){return this.layout.backend_repr()}
    has_trivial_abi(){return this.layout.has_trivial_abi()}
    is_1zst(){return this.layout.is_1zst()}
    is_uninhabited(){return this.layout.is_uninhabited()}
    is_zst(){return this.layout.is_zst()}
    field(cx:LayoutCx,i:number){const f=this.ty.ty_and_layout_field(this,cx,i);return new TyAndLayout(f.ty,f.layout)}
    debug(pretty:boolean){
        const ty=this.ty.display(),layout=this.layout.debug(pretty)
        return pretty?"TyAndLayout {\\n    ty: "+ty+",\\n    layout: "+layout.replaceAll("\\n","\\n    ")+",\\n}":"TyAndLayout { ty: "+ty+", layout: "+layout+" }"
    }
}
`;
}

import {projection,select,upstream,writeFragments} from "./projection";

export async function layoutFragments(){
  const abi="rustc_abi/src/layout", middle="rustc_middle/src/ty/layout", utils="rustc_ty_utils/src/layout";
  return [
    projection(abi,select(await upstream(abi),
      "impl<Cx: HasDataLayout> LayoutCalculator<Cx> {","pub fn layout_of_array_like","element: &LayoutData<FieldIdx, VariantIdx>, count_if_sized: Option<u64>,",
      "let count = count_if_sized.unwrap_or(0); let size = element.size.checked_mul(count, &self.cx).ok_or(LayoutCalculatorError::SizeOverflow)?;",
      "Ok(LayoutData { variants: Variants::Single { index: VariantIdx::new(0) },","fields: FieldsShape::Array { stride: element.size, count },","backend_repr: BackendRepr::Memory { sized: count_if_sized.is_some() },","uninhabited: element.uninhabited && count != 0, align: element.align, size, max_repr_align: None,",
      "unadjusted_abi_align: element.align, trivial_abi: element.trivial_abi && count_if_sized.is_some(),",
      "pub fn layout_of_univariant","fields: &IndexSlice<FieldIdx, F>, repr: &ReprOptions, kind: StructKind,","let layout = self.layout_of_univariant_biased(fields, repr, kind, NicheBias::Start);","layout }",
      "fn layout_of_univariant_biased","fields: &IndexSlice<FieldIdx, F>, repr: &ReprOptions, kind: StructKind,",
      "let pack = repr.pack;","let mut align = Align::ONE; let mut max_repr_align = repr.align;","let mut in_memory_order: IndexVec<u32, FieldIdx> = fields.indices().collect(); let optimize_field_order = !repr.inhibit_struct_field_reordering(); let end = if let StructKind::MaybeUnsized = kind { fields.len() - 1 } else { fields.len() };",
      "if optimize_field_order && fields.len() > 1 {","let alignment_group_key = |layout: &F| { if let Some(pack) = pack { layout.align.min(pack).bytes() } else { let align = layout.align.bytes(); let size = layout.size.bytes();","let size_as_align = align.max(size).trailing_zeros();","size_as_align as u64 } };","optimizing.sort_by_key","cmp::Reverse(alignment_group_key(f))",
      "let mut offsets = IndexVec::from_elem(Size::ZERO, fields); let mut offset = Size::ZERO;",
      "if let StructKind::Prefixed(prefix_size, prefix_align) = kind { let prefix_align = if let Some(pack) = pack { prefix_align.min(pack) } else { prefix_align }; align = align.max(prefix_align); offset = prefix_size.align_to(prefix_align); }","for &i in &in_memory_order { let field = &fields[i];","let field_align = if let Some(pack) = pack { field.align.min(pack) } else { field.align };","offset = offset.align_to(field_align); align = align.max(field_align); max_repr_align = max_repr_align.max(field.max_repr_align);",
      "offsets[i] = offset;","offset = offset.checked_add(field.size, dl).ok_or(LayoutCalculatorError::SizeOverflow)?; }",
      "let unadjusted_abi_align = align; if let Some(repr_align) = repr.align { align = align.max(repr_align); }",
      "let min_size = offset; let size = min_size.align_to(align); if size.bytes() >= dl.obj_size_bound() { return Err(LayoutCalculatorError::SizeOverflow); }","Ok(LayoutData { variants: Variants::Single { index: VariantIdx::new(0) },","fields: FieldsShape::Arbitrary { offsets, in_memory_order },","align, size, max_repr_align, unadjusted_abi_align,"
    ),[`import { Variants, VariantIdx, IndexVec, LayoutData, Size, Align, FieldsShape, ReprOptions, StructKind, trailing_zeros } from "../../../src/layout";

export class LayoutCalculator {
    layout_of_array_like(element: LayoutData, count_if_sized?: number): LayoutData {
        if (!(element instanceof LayoutData)) throw TypeError("element");
        let count = count_if_sized ?? 0;
        let size = element.size.checked_mul(count).ok_or("LayoutCalculatorError::SizeOverflow");
        return new LayoutData({
            variants: Variants.Single(VariantIdx.new(0)),
            fields: FieldsShape.Array(element.size, count),
            backend_repr: { sized: count_if_sized !== undefined },
            uninhabited: element.uninhabited && count != 0,
            align: element.align,
            size,
            max_repr_align: 0,
            unadjusted_abi_align: element.align,
            trivial_abi: element.trivial_abi && count_if_sized !== undefined,
        });
    }

    layout_of_univariant(fields: LayoutData[], repr: ReprOptions, kind: StructKind) {
        let layout = this.layout_of_univariant_biased(fields, repr, kind);
        return layout;
    }

    layout_of_univariant_biased(fields: LayoutData[], repr: ReprOptions, kind: StructKind): LayoutData {
        let pack = repr.pack;
        let align = Align.ONE;
        let max_repr_align = repr.align;
        let ordered = IndexVec.indices(fields);
        let optimize_field_order = !repr.inhibit_struct_field_reordering();
        let end = kind === "MaybeUnsized" ? fields.length - 1 : fields.length;
        if (optimize_field_order && fields.length > 1) {
            let alignment_group_key = (layout: LayoutData) => {
                if (pack) {
                    return Math.min(layout.align, pack);
                } else {
                    let align = layout.align;
                    let size = layout.size.bytes;
                    let size_as_align = trailing_zeros(Math.max(align, size));
                    return size_as_align;
                }
            };
            for (let slot of ordered) { let { field } = slot; slot.key = alignment_group_key(field); }
            IndexVec.sort_by_key(ordered, end);
        }
        let offsets = IndexVec.from_elem(Size.ZERO, fields);
        let offset = Size.ZERO;
        if (typeof kind !== "string") {
            let prefix_size = kind.prefix_size, prefix_align = Number(kind.prefix_align);
            if (!(prefix_size instanceof Size)) throw TypeError("prefix");
            prefix_align = pack ? Math.min(prefix_align, pack) : prefix_align;
            align = Math.max(align, prefix_align);
            offset = prefix_size.align_to(prefix_align);
        }
        let in_memory_order: number[] = [];
        for (let { i, field } of ordered) {
            in_memory_order.push(i);
            let field_align = pack ? Math.min(field.align, pack) : field.align;
            offset = offset.align_to(field_align);
            align = Math.max(align, field_align);
            max_repr_align = Math.max(max_repr_align, field.max_repr_align);
            offsets.fill(offset, i, i + 1);
            offset = offset.checked_add(field.size).ok_or("LayoutCalculatorError::SizeOverflow");
        }
        let unadjusted_abi_align = align;
        if (repr.align) {
            align = Math.max(align, repr.align);
        }
        let min_size = offset;
        let size = min_size.align_to(align);
        if (size.bytes >= Number.MAX_SAFE_INTEGER) throw RangeError("LayoutCalculatorError::SizeOverflow");
        return new LayoutData({
            variants: Variants.Single(VariantIdx.new(0)),
            fields: FieldsShape.Arbitrary(offsets, in_memory_order),
            align,
            size,
            max_repr_align,
            unadjusted_abi_align,
        });
    }
}`]),
    projection(middle,select(await upstream(middle),
      "fn discr_range_of_repr<'tcx>(tcx: TyCtxt<'tcx>, ty: Ty<'tcx>, repr: &ReprOptions, min_negative: i128, max_positive: u128,) -> (abi::Integer, Signedness) {",
      "let unsigned_fit = abi::Integer::fit_unsigned(cmp::max(min_negative.cast_unsigned(), max_positive)); let signed_fit = cmp::max(abi::Integer::fit_signed(min_negative), abi::Integer::fit_signed(max_positive.cast_signed()),);",
      "if let Some(ity) = repr.int { let discr = abi::Integer::from_attr(&tcx, ity); let fit = match ity.signedness() { Signedness::Signed => signed_fit, Signedness::Unsigned => unsigned_fit, }; if discr < fit {","return (discr, ity.signedness()); } let at_least = if repr.c() { tcx.data_layout().c_enum_min_size } else { abi::Integer::I8 }; if unsigned_fit <= signed_fit { (cmp::max(unsigned_fit, at_least), Signedness::Unsigned) } else { (cmp::max(signed_fit, at_least), Signedness::Signed) } }"
    ),[`import { LayoutQuery, abi, cmp, ReprOptions, Signedness, Integer } from "../../../../src/layout";

export function discr_range_of_repr(tcx: LayoutQuery, repr: ReprOptions, min_negative: bigint, max_positive: bigint): [Integer, Signedness] {
    let unsigned_fit = abi.Integer.fit_unsigned(cmp.max(BigInt.asUintN(128, min_negative), max_positive));
    let signed_fit = Math.max(
        abi.Integer.fit_signed(min_negative),
        abi.Integer.fit_signed(BigInt.asIntN(128, max_positive)),
    );
    if (repr.int) {
        let ity = repr.int;
        let discr = abi.Integer.from_attr(tcx, ity);
        let fit = ity.signedness() === Signedness.Signed ? signed_fit : unsigned_fit;
        if (discr < fit) throw RangeError("Integer::discr_range_of_repr");
        return [discr, ity.signedness()];
    }
    let at_least = repr.c ? tcx.data_layout().c_enum_min_size : Integer.I8;
    if (unsigned_fit <= signed_fit) {
        return [Math.max(unsigned_fit, at_least), Signedness.Unsigned];
    } else {
        return [Math.max(signed_fit, at_least), Signedness.Signed];
    }
}

`]),
    projection(utils,select(await upstream(utils),
      "fn layout_of_uncached<'tcx>(cx: &LayoutCx<'tcx>, ty: Ty<'tcx>,) -> Result<Layout<'tcx>, &'tcx LayoutError<'tcx>> {","let tcx = cx.tcx(); let dl = cx.data_layout(); let map_layout = |result: Result<_, _>| match result { Ok(layout) => Ok(tcx.mk_layout(layout)),","let scalar_unit = |value: Primitive| { let size = value.size(dl); assert!(size.bits() <= 128); Scalar::Initialized { value, valid_range: WrappingRange::full(size) } }; let scalar = |value: Primitive| tcx.mk_layout(LayoutData::scalar(cx, scalar_unit(value)));",
      "let univariant = |tys: &[Ty<'tcx>], kind| { let fields = tys.iter().map(|ty| cx.layout_of(*ty)).try_collect::<IndexVec<_, _>>()?; let repr = ReprOptions::default(); map_layout(cx.calc.layout_of_univariant(&fields, &repr, kind)) };",
      "Ok(match ty.kind() {",
      "ty::Bool => tcx.mk_layout(LayoutData::scalar(cx, Scalar::Initialized { value: Primitive::Bool, valid_range: WrappingRange { start: 0, end: 1 }, }, )), ty::Char => tcx.mk_layout(LayoutData::scalar(cx, Scalar::Initialized { value: Int(I32, Signedness::Unsigned), valid_range: WrappingRange { start: 0, end: 0x10FFFF }, }, )), ty::Int(ity) => scalar(Int(abi::Integer::from_int_ty(dl, ity), Signedness::Signed)), ty::Uint(ity) => scalar(Int(abi::Integer::from_uint_ty(dl, ity), Signedness::Unsigned)),",
      "ty::Ref(_, pointee, _) | ty::RawPtr(pointee, _) => { let mut data_ptr = scalar_unit(Pointer(AddressSpace::ZERO)); if !ty.is_raw_ptr() { data_ptr.valid_range_mut().start = 1; } if pointee.is_sized(tcx, cx.typing_env) { return Ok(tcx.mk_layout(LayoutData::scalar(cx, data_ptr))); } let metadata =","let unsized_part = tcx.struct_tail_for_codegen(pointee, cx.typing_env); match unsized_part.kind() {","ty::Slice(_) | ty::Str => { scalar_unit(Int(dl.ptr_sized_integer(), Signedness::Unsigned)) }","tcx.mk_layout(LayoutData::scalar_pair(cx, data_ptr, metadata)) }",
      "ty::Array(element, count) => { let count = extract_const_value(cx, ty, count)? .try_to_target_usize(tcx) .ok_or_else(|| error(cx, LayoutError::Unknown(ty)))?;","let element = cx.layout_of(element)?; map_layout(cx.calc.layout_of_array_like(&element, Some(count)))? }",
      "ty::Slice(element) => { let element = cx.layout_of(element)?; map_layout(cx.calc.layout_of_array_like(&element, None)",
      "ty::Str => { let element = scalar(Int(I8, Signedness::Unsigned)); map_layout(cx.calc.layout_of_array_like(&element, None)",
      "ty::Tuple(tys) => { let kind = if tys.len() == 0 { StructKind::AlwaysSized } else { StructKind::MaybeUnsized }; univariant(tys, kind)? }",
      "ty::Adt(def, args) => { let variants = def.variants().iter().map(|v| { v.fields.iter().map(|field| cx.layout_of(field.ty(tcx, args).skip_norm_wip())).try_collect::<IndexVec<_, _>>() }).try_collect::<IndexVec<VariantIdx, _>>()?;",
      "let niche_optimizations =","NicheOptimizations::Disabled,",
      "let discr_range_of_repr = |min: RangeFrom<i128>, max: RangeToInclusive<u128>| { abi::Integer::discr_range_of_repr(tcx, ty, &def.repr(), min.start, max.last) };",
      "let discriminants_iter = || { def.is_enum().then(|| def.discriminants(tcx).map(|(v, d)| (v, d.val))).into_flat_iter() };",
      "let maybe_unsized = def.is_struct()","is_sized(tcx, typing_env)","let mut layout = cx.calc.layout_of_struct_or_enum(&def.repr(), &variants, def.is_enum(), niche_optimizations, discr_range_of_repr, discriminants_iter(), !maybe_unsized,)",
      `if !maybe_unsized && layout.is_unsized() { bug!("got unsized layout for type that cannot be unsized {ty:?}: {layout:#?}"); }`
    ),[`import { LayoutCx, LayoutTy, ReprOptions, StructKind, Primitive, Pointer, AddressSpace, LayoutData, WrappingRange, Signedness, Int, I8, I32, extract_const_value, abi, NicheOptimizations } from "../../../src/layout";

export function layout_of_uncached(cx: LayoutCx, ty: LayoutTy) {
    let tcx = cx.tcx();
    let dl = cx.data_layout();
    let map_layout = (layout: LayoutData) => tcx.mk_layout(layout);
    let scalar_unit = (value: Primitive) => {
        let size = value.size(dl);
        if (!(size.bits() <= 128)) throw RangeError("scalar");
        return { value, valid_range: WrappingRange.full(size) };
    };
    let scalar = (value: Primitive) => tcx.mk_layout(LayoutData.scalar(cx, scalar_unit(value)));
    let univariant = (tys: LayoutTy[], kind: string) => {
        let fields = tys.map(ty => cx.layout_of(ty));
        let repr = ReprOptions.default();
        return map_layout(cx.calc.layout_of_univariant(fields, repr, kind));
    };
    switch (ty.kind) {
        case "Bool": return tcx.mk_layout(LayoutData.scalar(cx, {
            value: Primitive.Bool,
            valid_range: { start: 0, end: 1 },
        }));
        case "Char": return tcx.mk_layout(LayoutData.scalar(cx, {
            value: Int(I32, Signedness.Unsigned),
            valid_range: { start: 0, end: 0x10FFFF },
        }));
        case "Int": return scalar(Int(abi.Integer.from_int_ty(dl, ty.count), Signedness.Signed));
        case "Uint": return scalar(Int(abi.Integer.from_uint_ty(dl, ty.count), Signedness.Unsigned));
        case "Ref": case "RawPtr": {
            let pointee = ty.fields[0];
            let data_ptr = scalar_unit(Pointer(AddressSpace.ZERO));
            if (!ty.is_raw_ptr()) {
                data_ptr.valid_range.start = 1;
            }
            if (pointee.is_sized(tcx, cx.typing_env)) {
                return tcx.mk_layout(LayoutData.scalar(cx, data_ptr));
            }
            let unsized_part = tcx.struct_tail_for_codegen(pointee, cx.typing_env);
            if (unsized_part.kind !== "Slice" && unsized_part.kind !== "Str") throw TypeError("pointee");
            let metadata = scalar_unit(Int(dl.ptr_sized_integer(), Signedness.Unsigned));
            return tcx.mk_layout(LayoutData.scalar_pair(cx, data_ptr, metadata));
        }
        case "Array": {
            let count = extract_const_value(cx, ty, ty.count).try_to_target_usize(tcx);
            if (count === undefined) throw RangeError("LayoutError::Unknown");
            let element = cx.layout_of(ty.fields[0]);
            return map_layout(cx.calc.layout_of_array_like(element, count));
        }
        case "Slice": {
            let element = cx.layout_of(ty.fields[0]);
            return map_layout(cx.calc.layout_of_array_like(element));
        }
        case "Str": {
            let element = scalar(Int(I8, Signedness.Unsigned));
            return map_layout(cx.calc.layout_of_array_like(element));
        }
        case "Tuple": {
            let tys = ty.fields;
            let kind = tys.length == 0 ? StructKind.AlwaysSized : StructKind.MaybeUnsized;
            return univariant(tys, kind);
        }
        case "Adt": {
            let def = ty;
            let variants = def.variants().map(v => {
                return v.fields.map(field => cx.layout_of(field));
            });
            let niche_optimizations = NicheOptimizations.Disabled;
            let discr_range_of_repr = (min: bigint, max: bigint) => {
                return abi.Integer.discr_range_of_repr(tcx, def.repr(), min, max);
            };
            let discriminants_iter = () => {
                return def.is_enum() ? def.discriminants(tcx).map(d => d.val) : [];
            };
            let maybe_unsized = def.is_struct() && !def.is_sized(tcx, cx.typing_env);
            let layout = cx.calc.layout_of_struct_or_enum(
                def.repr(),
                variants,
                def.is_enum(),
                niche_optimizations,
                discr_range_of_repr,
                discriminants_iter(),
                !maybe_unsized,
            );
            if (!maybe_unsized && LayoutData.is_unsized(layout)) {
                throw Error("got unsized layout for type that cannot be unsized {ty:?}: {layout:#?}");
            }
            return layout;
        }
        default: throw TypeError(ty.kind);
    }
}`])
  ];
}
if(import.meta.main)await writeFragments(await layoutFragments());

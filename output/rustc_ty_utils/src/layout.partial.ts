import { LayoutCx, LayoutTy, ReprOptions, StructKind, Primitive, Pointer, AddressSpace, LayoutData, WrappingRange, Signedness, Int, I8, I32, extract_const_value, abi, NicheOptimizations } from "../../../src/layout";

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
}

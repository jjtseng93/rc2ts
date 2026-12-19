import { Variants, VariantIdx, IndexVec, LayoutData, Size, Align, FieldsShape, ReprOptions, StructKind, trailing_zeros } from "../../../src/layout";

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
}

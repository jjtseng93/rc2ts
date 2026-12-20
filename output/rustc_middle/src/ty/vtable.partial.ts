import { TyCtxt, TraitRef, VtblEntry, Allocation, Scalar, Pointer, Mutability, alloc_range } from "../../../../src/vtable";

export const COMMON_VTABLE_ENTRIES_DROPINPLACE = 0;
export const COMMON_VTABLE_ENTRIES_SIZE = 1;
export const COMMON_VTABLE_ENTRIES_ALIGN = 2;

export function vtable_min_entries(tcx: TyCtxt, trait_ref: TraitRef | null) {
    let count = TyCtxt.COMMON_VTABLE_ENTRIES.length;
    if (!trait_ref) return count;
    for (let def_id of tcx.supertrait_def_ids(trait_ref.def_id)) {
        count += tcx.own_existential_vtable_entries(def_id).length;
    }
    return count;
}

export function vtable_allocation_provider(tcx: TyCtxt, key: {ty:string, poly_trait_ref:TraitRef | null}) {
    let {ty, poly_trait_ref} = key;
    let vtable_entries;
    if (poly_trait_ref) {
        let trait_ref = poly_trait_ref.with_self_ty(tcx, ty);
        trait_ref = tcx.erase_and_anonymize_regions(trait_ref);
        vtable_entries = tcx.vtable_entries(trait_ref);
    } else {
        vtable_entries = TyCtxt.COMMON_VTABLE_ENTRIES;
    }
    if (vtable_entries.length < vtable_min_entries(tcx, poly_trait_ref)) throw Error("vtable size");
    let layout = tcx.layout_of(ty);
    if (!layout.is_sized()) throw Error("can't create a vtable for an unsized type");
    let size = layout.size.bytes();
    let align = layout.align.bytes();
    let ptr_size = tcx.data_layout.pointer_size();
    let ptr_align = tcx.data_layout.pointer_align();
    let vtable_size = ptr_size * vtable_entries.length;
    let vtable = new Allocation(vtable_size, ptr_align);
    for (let idx=0; idx<vtable_entries.length; idx++) {
        let entry = vtable_entries[idx];
        if (!(entry instanceof VtblEntry)) throw Error("vtable entry");
        let scalar: string;
        switch (entry.kind) {
            case VtblEntry.MetadataDropInPlace:
                scalar = Scalar.from_maybe_pointer(Pointer.null(), tcx);
                break;
            case VtblEntry.MetadataSize: scalar = Scalar.from_uint(size, ptr_size); break;
            case VtblEntry.MetadataAlign: scalar = Scalar.from_uint(align, ptr_size); break;
            case VtblEntry.Vacant.kind: continue;
            default:
                let fn_alloc_id = tcx.reserve_and_set_fn_alloc(entry.instance);
                let fn_ptr = Pointer.from(fn_alloc_id);
                scalar = Scalar.from_pointer(fn_ptr, tcx);
        }
        vtable.write_scalar(tcx, alloc_range(ptr_size * idx, ptr_size), scalar);
    }
    vtable.mutability = Mutability.Not;
    return tcx.reserve_and_set_memory_alloc(tcx.mk_const_alloc(vtable));
}

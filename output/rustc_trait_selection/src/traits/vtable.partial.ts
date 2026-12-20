import { TyCtxt, TraitRef, is_vtable_safe_method, VtblEntry, Instance } from "../../../../src/vtable";

export function own_existential_vtable_entries(tcx: TyCtxt, trait_def_id: string) {
    return tcx.arena.alloc_from_iter(own_existential_vtable_entries_iter(tcx, trait_def_id));
}

function own_existential_vtable_entries_iter(tcx: TyCtxt, trait_def_id: string) {
    let trait_methods = tcx.associated_items(trait_def_id).in_definition_order().filter(item => item.is_fn());
    let own_entries = trait_methods.filter_map(trait_method => {
        let def_id = trait_method.def_id;
        if (trait_method.defaultness(tcx).is_final()) return null;
        if (!is_vtable_safe_method(tcx, trait_def_id, trait_method)) return null;
        return def_id;
    });
    return own_entries;
}

export function vtable_entries(tcx: TyCtxt, trait_ref: TraitRef) {
    if (!(trait_ref instanceof TraitRef)) throw Error("trait ref");
    let entries: VtblEntry[] = [];
    for (let entry of TyCtxt.COMMON_VTABLE_ENTRIES) entries.push(entry);
    let existential_trait_ref = TraitRef.erase_self_ty(tcx, trait_ref);
    let own_existential_entries = tcx.own_existential_vtable_entries(existential_trait_ref.def_id);
    for (let def_id of own_existential_entries) {
        let args = tcx.normalize_erasing_regions(trait_ref);
        if (tcx.instantiate_and_check_impossible_clauses(def_id, args)) {
            entries.push(VtblEntry.Vacant);
            continue;
        }
        let instance = Instance.resolve_for_vtable(tcx, def_id, args);
        entries.push(VtblEntry.Method(instance));
    }
    return entries;
}

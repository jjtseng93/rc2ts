import { TyCtxt, MonoItem, SharedState, Limit, CollectionMode } from "../../../src/mono";

export function collect_items_root(tcx: TyCtxt, starting_item: MonoItem, state: SharedState, recursion_limit: Limit) {
    if (!state.visited.insert(starting_item.node)) return;
    let recursion_depths = new Map<string, number>();
    collect_items_rec(tcx, starting_item, state, recursion_depths, recursion_limit, CollectionMode.UsedItems);
}

function collect_items_rec(tcx: TyCtxt, starting_item: MonoItem, state: SharedState, recursion_depths: Map<string, number>, recursion_limit: Limit, mode: CollectionMode) {
    let used_items: MonoItem[] = [];
    let instance = starting_item.node;
    let recursion_depth_reset = check_recursion_limit(tcx, instance, starting_item.span, recursion_depths, recursion_limit);
    let used = tcx.items_of_instance(instance, mode);
    for (let item of used) used_items.push(item);
    if (mode === CollectionMode.UsedItems) {
        state.usage_map.set(starting_item.node, used_items);
    }
    if (mode === CollectionMode.UsedItems) {
        let retained: MonoItem[] = [];
        for (let k of used_items) if (state.visited.insert(k.node)) retained.push(k);
        used_items = retained;
    }
    for (let i=0; i<used_items.length; i++) {
        let used_item = used_items[i];
        collect_items_rec(tcx, used_item, state, recursion_depths, recursion_limit, CollectionMode.UsedItems);
    }
    let [def_id, depth] = recursion_depth_reset;
    recursion_depths.set(def_id, depth);
}

function check_recursion_limit(tcx: TyCtxt, instance: string, span: string, recursion_depths: Map<string, number>, recursion_limit: Limit): [string, number] {
    let def_id = tcx.def_id(instance);
    let recursion_depth = Number(recursion_depths.get(def_id) ?? 0);
    let adjusted_recursion_depth = recursion_depth;
    if (!recursion_limit.value_within_limit(adjusted_recursion_depth)) {
        let def_path_str = tcx.def_path_str(def_id);
        throw Error("recursion limit " + def_path_str + " at " + span);
    }
    recursion_depths.set(def_id, recursion_depth + 1);
    return [def_id, recursion_depth];
}

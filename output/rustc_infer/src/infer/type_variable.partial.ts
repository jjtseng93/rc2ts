import { Ty, TyVid, TypeVariableStorage, TypeVariableValue, debug_assert } from "../../../../src/generic-types";

export class TypeVariableTable {
    storage = new TypeVariableStorage();
    var_origin(vid: TyVid) { return this.storage.values.get(vid).origin; }
    equate(a: TyVid, b: TyVid) {
        let self = this;
        debug_assert(self.probe(a).is_unknown());
        debug_assert(self.probe(b).is_unknown());
        self.eq_relations().union(a, b);
    }
    instantiate(vid: TyVid, ty: Ty) {
        let self = this;
        vid = self.root_var(vid);
        debug_assert(!ty.is_ty_var(), "instantiating ty var with var: {vid:?} {ty:?}");
        debug_assert(self.probe(vid).is_unknown());
        self.eq_relations().union_value(vid, TypeVariableValue.Known({ value: ty }));
    }
    new_var(universe: number, origin: string) {
        let self = this;
        let eq_key = self.eq_relations().new_key(TypeVariableValue.Unknown({ universe }));
        let index = self.storage.values.push({ origin }) - 1;
        debug_assert(eq_key.vid === index);
        return index;
    }
    num_vars() { let self = this; return self.storage.values.length; }
    root_var(vid: TyVid) { let self = this; return self.eq_relations().find(vid).vid; }
    probe(vid: TyVid) { let self = this; return self.inlined_probe(vid); }
    inlined_probe(vid: TyVid) { let self = this; return self.eq_relations().inlined_probe_value(vid); }
    eq_relations() { let self = this; return self.storage.eq_relations; }
}

import * as ty from "../../../../../src/variance";

export function cx(self: ty.TypeRelation) { return self.infcx.tcx; }

export function relate_ty_args(self: ty.TypeRelation, a_ty: ty.Ty, b_ty: ty.Ty, def_id: string, a_args: ty.Ty[], b_args: ty.Ty[]) {
    if (self.ambient_variance === ty.Invariant) {
        ty.relate_args_invariantly(self, a_args, b_args);
        return a_ty;
    }
    let variances = self.cx().variances_of(def_id);
    return ty.combine_ty_args(self.infcx, self, a_ty, b_ty, variances, a_args, b_args, _ => a_ty);
}

export function relate_with_variance(self: ty.TypeRelation, variance: number, _info: number, a: ty.Ty, b: ty.Ty): ty.Ty {
    let old_ambient_variance = self.ambient_variance;
    self.ambient_variance = self.ambient_variance.xform(variance);
    try {
        let r = self.ambient_variance === ty.Bivariant ? a : self.relate(a, b);
        return r;
    } finally {
        self.ambient_variance = old_ambient_variance;
    }
}

export function tys(self: ty.TypeRelation, a: ty.Ty, b: ty.Ty): ty.Ty {
    if (a === b) return a;
    let infcx = self.infcx;
    a = infcx.shallow_resolve(a);
    b = infcx.shallow_resolve(b);
    if (a.is_ty_var() && b.is_ty_var()) {
        let a_id = a.vid, b_id = b.vid;
        if (self.ambient_variance === ty.Invariant) {
            infcx.inner.borrow_mut().type_variables().equate(a_id, b_id);
        } else if (self.ambient_variance === ty.Bivariant) {
            throw Error("Expected bivariance to be handled in relate_with_variance");
        }
    } else if (a.is_ty_var()) {
        let a_vid = a.vid;
        infcx.instantiate_ty_var(self, true, a_vid, self.ambient_variance, b);
    } else if (b.is_ty_var()) {
        let b_vid = b.vid;
        infcx.instantiate_ty_var(self, false, b_vid, self.ambient_variance.xform(ty.Contravariant), a);
    } else {
        infcx.super_combine_tys(self, a, b);
    }
    return a;
}

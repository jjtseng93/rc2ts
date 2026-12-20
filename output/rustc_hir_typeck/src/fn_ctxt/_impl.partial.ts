import { GenericParamDef, Ty, FnCtxt, ObligationCauseCode, traits } from "../../../../src/generic-types";

export function inferred_kind(self: FnCtxt, preceding_args: Ty[], param: GenericParamDef, infer_args: boolean) {
    let tcx = self.fcx.tcx;
    if (!infer_args) {
        let value = param.default_value(tcx);
        if (value) return value.instantiate(tcx, preceding_args);
    }
    return self.fcx.var_for_def(self.span, param);
}

export function instantiate_value_path(self: FnCtxt, span: string, def_id: string, args: Ty[], hir_id: string) {
    let tcx = self.tcx;
    add_required_obligations_for_hir(self, span, def_id, args, hir_id);
    let ty = tcx.type_of(def_id);
    let ty_instantiated = self.normalize(span, ty.instantiate(tcx, args));
    return ty_instantiated;
}

export function add_required_obligations_for_hir(self: FnCtxt, span: string, def_id: string, args: Ty[], hir_id: string) {
    add_required_obligations_with_code(self, span, def_id, args, (idx, span) => {
        return ObligationCauseCode.WhereClauseInExpr(def_id, span, hir_id, idx);
    });
}

function add_required_obligations_with_code(self: FnCtxt, span: string, def_id: string, args: Ty[], code: (idx: number, span: string) => string) {
    let param_env = self.param_env;
    let bounds = self.tcx.clauses_of(def_id).instantiate(self.tcx, args);
    traits.predicates_for_generics(
        (idx, clause_span) => self.cause(span, code(idx, clause_span)),
        clause => self.normalize(span, clause),
        param_env, bounds,
    ).forEach(obligation => {
        self.register_predicate(obligation);
    });
}

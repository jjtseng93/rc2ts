import { hir, LocalVarId, Pat, PatKind, PatBinding, PatExtra, TypeckResults, TyCtxt, Base as ThirBuildCx, ty, Span, Option, Box, None, BindingPat, CanonicalUserTypeAnnotation } from "../../../../../src/thir-cx";

export class PatCtxt<tcx> {
    constructor(readonly upper: ThirBuildCx<tcx>, readonly tcx: TyCtxt<tcx>, readonly typeck_results: TypeckResults) {}

    static pat_from_hir<tcx>(upper: ThirBuildCx<tcx>, tcx: TyCtxt<tcx>, typeck_results: TypeckResults, pat: hir.Pat<tcx>, let_stmt_type: Option<hir.Ty<tcx>>): Box<Pat<tcx>> {
        let pcx = new PatCtxt(upper, tcx, typeck_results);
        let thir_pat = pcx.lower_pattern(pat);
        if (let_stmt_type) {
            let user_ty = typeck_results.user_provided_types().get(let_stmt_type.hir_id);
            if (user_ty !== undefined) {
                let annotation: CanonicalUserTypeAnnotation<tcx> = {
                    user_ty,
                    span: let_stmt_type.span,
                    inferred_ty: typeck_results.node_type(let_stmt_type.hir_id),
                };
                thir_pat.extra ??= PatExtra.default();
                thir_pat.extra.ascriptions.push({ annotation, variance: ty.Covariant });
            }
        }
        return thir_pat;
    }

    lower_pattern(pat: hir.Pat<tcx>): Box<Pat<tcx>> {
        let self = this;
        let unadjusted_pat = self.lower_pattern_unadjusted(pat);
        return unadjusted_pat;
    }

    lower_pattern_unadjusted(pat: hir.Pat<tcx>): Box<Pat<tcx>> {
        let self = this;
        let ty = self.typeck_results.node_type(pat.hir_id);
        let span = pat.span;
        let kind: PatKind<tcx>;
        if (pat.kind instanceof BindingPat) {
            let { binding_id: id, ident, sub } = pat.kind;
            let thir_pat_span = span;
            let ident_span = ident.span;
            if (Span.contains(span, ident_span)) {
                thir_pat_span = Span.with_hi(span, ident_span.hi);
            }
            let mode = self.typeck_results.pat_binding_modes().get(pat.hir_id);
            if (mode === undefined) throw Error("missing binding mode");
            let var_ty = ty;
            let thir_pat_ty = ty;
            kind = new PatBinding({
                mode, name: ident.name, var: LocalVarId(id), ty: var_ty,
                subpattern: self.lower_opt_pattern(sub),
                is_primary: id === pat.hir_id,
                is_shorthand: false,
            });
            return { ty: thir_pat_ty, span: thir_pat_span, kind, extra: None };
        }
        kind = pat.kind;
        return { span, ty, kind, extra: None };
    }

    lower_opt_pattern(pat: Option<hir.Pat<tcx>>): Option<Box<Pat<tcx>>> {
        let self = this;
        return pat && self.lower_pattern(pat);
    }

}

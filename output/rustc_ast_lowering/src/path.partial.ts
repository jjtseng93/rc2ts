import { Failure, hir, Res, PartialRes, Span, Symbol, NodeId, Option, None, QSelf, Path, PathSegment, AllowReturnTypeNotation, GenericArgsMode, ImplTraitContext, TraitBoundModifiers, ParamMode } from "../../../src/lowering";
import { LoweringContext as Base } from "./lib.partial";

export class LoweringContext<hir> extends Base<hir> {
    lower_qpath(id: NodeId, qself: Option<QSelf>, p: Path, param_mode: ParamMode, allow_return_type_notation: AllowReturnTypeNotation, itctx: ImplTraitContext, modifiers: Option<TraitBoundModifiers>): hir.QPath<hir> {
        let self = this;
        if (qself || modifiers) throw SyntaxError();
        let partial_res = self.get_partial_res(id) ?? new PartialRes(Res.Err);
        let base_res = partial_res.base_res();
        let unresolved_segments = partial_res.unresolved_segments();
        let res = self.lower_res(base_res);
        let path_span_lo = Span.shrink_to_lo(p.span);
        let proj_start = p.segments.length - unresolved_segments;
        let path = self.arena.alloc({
            res,
            segments: self.arena.alloc_from_iter_segments(p.segments.slice(0, proj_start).map(
                segment => {
                    let generic_args_mode = base_res instanceof Failure ? GenericArgsMode.Silence : GenericArgsMode.Err;
                    return self.lower_path_segment(
                        p.span, segment, param_mode, generic_args_mode, itctx, None,
                    );
                },
            )),
            span: self.lower_span(proj_start ? Span.to(path_span_lo, p.segments[proj_start - 1].ident.span) : path_span_lo),
        });
        if (unresolved_segments === 0) return hir.QPath.Resolved(qself, path);
        throw SyntaxError();
    }

    lower_path_segment(path_span: Span, segment: PathSegment, param_mode: ParamMode, generic_args_mode: GenericArgsMode, itctx: ImplTraitContext, bound_modifier_allowed_features: Option<readonly Symbol[]>): hir.PathSegment<hir> {
        let self = this;
        if (segment.args) throw SyntaxError();
        let res = self.expect_full_res(segment.id);
        let hir_id = self.lower_node_id(segment.id);
        let infer_args = param_mode === ParamMode.Optional;
        return {
            ident: self.lower_ident(segment.ident),
            hir_id,
            res: self.lower_res(res),
            infer_args,
            args: None,
            delegation_child_segment: false,
        };
    }
}

import { Visitor, Definition, BindingMode, Expr, Local, Pat, Ty, PrimTy, PartialRes, Ident, Span, sym, Finalize, Res, Segment, Block, Path, QSelf, NodeId, Namespace, ValueNS, TypeNS, Option, None, PathSource, Bindings, Rib, Ribs } from "../../../src/late";

export enum PatternSource {
    Match,
    Let,
    For,
    FnParam,
}

export enum PatBoundCtx {
    Product,
    Or,
}

export enum RecordPartialRes {
    Yes,
    No,
}


type PatternBindings = [PatBoundCtx, Bindings][];

export class DiagMetadata {
    current_let_binding: Option<readonly [Span, Option<Span>, Option<Span>]> = None;
    current_pat: Option<Pat> = None;
    in_assignment: Option<Span> = None;
    is_assign_rhs = false;
    current_type_path: Option<Span> = None;
}

export class LateResolutionVisitor extends Visitor {
    readonly ribs = [new Ribs(), new Ribs()];
    last_block_rib?: Rib;
    readonly diag_metadata = new DiagMetadata();

    visit_block(block: Block) {
        let self = this;
        block.id = self.r.node_id(block.id);
        self.resolve_block(block);
    }

    visit_expr(expr: Expr) {
        let self = this;
        expr.id = self.r.expr_id(expr);
        self.resolve_expr(expr, None);
    }

    visit_pat(p: Pat) {
        let self = this;
        let prev = self.diag_metadata.current_pat;
        self.diag_metadata.current_pat = p;
        if (p.kind.tag === "Ident" && p.kind.sub) self.visit_pat(p.kind.sub);
        self.diag_metadata.current_pat = prev;
    }

    visit_local(local: Local) {
        let self = this;
        let local_spans = local.pat.kind.tag === "Wild" ? None : [
            local.pat.span,
            local.ty?.span ?? None,
            local.kind.tag === "Init" ? local.kind.init.span : None,
        ] as const;
        let original = self.diag_metadata.current_let_binding;
        self.diag_metadata.current_let_binding = local_spans;
        self.resolve_local(local);
        self.diag_metadata.current_let_binding = original;
    }

    visit_ty(ty: Ty) {
        let self = this;
        if (!(ty instanceof Ty)) throw TypeError();
        ty.id = self.r.node_id(ty.id);
        let prev_ty = self.diag_metadata.current_type_path;
        if (ty.kind.tag === "Path") {
            self.diag_metadata.current_type_path = ty.span;
            let source = PathSource.Type;
            self.smart_resolve_path(ty.id, ty.kind.first, ty.kind.second, source);
        }
        self.walk_ty(ty);
        self.diag_metadata.current_type_path = prev_ty;
    }

    maybe_resolve_ident_in_lexical_scope(ident: Ident, ns: Namespace): Option<Res> {
        let self = this;
        return self.r.resolve_ident_in_lexical_scope(ident, self.ribs_for(ns));
    }

    resolve_ident_in_lexical_scope(ident: Ident, ns: Namespace): Option<Res> {
        let self = this;
        return self.r.resolve_ident_in_lexical_scope(ident, self.ribs_for(ns));
    }

    resolve_local(local: Local) {
        let self = this;
        if (local.ty) self.visit_ty(local.ty);
        if (local.kind.tag === "Init") self.visit_expr(local.kind.init);
        self.resolve_pattern_top(local.pat, PatternSource.Let);
    }

    resolve_pattern_top(pat: Pat, pat_src: PatternSource) {
        let self = this;
        let bindings: PatternBindings = [[PatBoundCtx.Product, new Bindings()]];
        self.resolve_pattern(pat, pat_src, bindings);
        self.apply_pattern_bindings(bindings);
    }

    apply_pattern_bindings(bindings: PatternBindings) {
        let self = this;
        let rib_bindings = self.innermost_rib_bindings(ValueNS);
        let pat_bindings = bindings.pop()?.[1];
        if (!pat_bindings) throw Error("tried applying nonexistent bindings from pattern");
        rib_bindings.extend(pat_bindings);
    }

    resolve_pattern(pat: Pat, pat_src: PatternSource, bindings: PatternBindings) {
        let self = this;
        self.visit_pat(pat);
        self.resolve_pattern_inner(pat, pat_src, bindings);
    }

    resolve_pattern_inner(pat: Pat, pat_src: PatternSource, bindings: PatternBindings) {
        let self = this;
        if (pat.kind.tag === "Ident") {
            let {mode: bmode, ident, sub} = pat.kind;
            let has_sub = sub !== None;
            let res = self.try_resolve_as_non_binding(pat_src, bmode, ident, has_sub)
                ?? self.fresh_binding(ident, pat.id, pat_src, bindings);
            self.r.record_partial_res(pat.id, new PartialRes(res));
            self.r.record_pat_span(pat.id, pat.span);
        }
    }

    fresh_binding(ident: Ident, pat_id: NodeId, pat_src: PatternSource, bindings: PatternBindings): Res {
        let self = this;
        let already_bound_and = bindings.some(([ctx, map]) => ctx === PatBoundCtx.Product && map.contains_key(ident));
        if (already_bound_and) self.r.report_error(ident.span, ident);
        let [, already_bound_or] = bindings.find(([ctx, map]) => ctx === PatBoundCtx.Or && map.contains_key(ident)) ?? [];
        let res = already_bound_or?.get(ident) ?? Res.Local(pat_id);
        bindings[bindings.length - 1][1].insert(ident, res);
        return res;
    }

    innermost_rib_bindings(ns: Namespace): Bindings {
        let self = this;
        return self.ribs_for(ns).last_mut().bindings;
    }

    try_resolve_as_non_binding(pat_src: PatternSource, ann: BindingMode, ident: Ident, has_sub: boolean): Option<Res> {
        let self = this;
        let is_syntactic_ambiguity = !has_sub && ann === BindingMode.NONE;
        let ls_binding = self.maybe_resolve_ident_in_lexical_scope(ident, ValueNS);
        if (!ls_binding) return None;
        let res = ls_binding;
        if (res instanceof Definition && is_syntactic_ambiguity &&
            (res.kind === "Const" || res.kind === "AssocConst" || res.kind === "ConstParam")) {
            return res;
        }
        return None;
    }

    smart_resolve_path(id: NodeId, qself: Option<QSelf>, path: Path, source: PathSource) {
        let self = this;
        if (self.r.partial_res_map.has(id)) return;
        self.smart_resolve_path_fragment(
            qself, Segment.from_path(path), source, Finalize.new(id, path.span), RecordPartialRes.Yes, None,
        );
    }

    smart_resolve_path_fragment(qself: Option<QSelf>, path: Segment[], source: PathSource, finalize: Finalize, record_partial_res: RecordPartialRes, parent_qself: Option<QSelf>): PartialRes {
        let self = this;
        let ns = source.namespace();
        let {node_id} = finalize;
        let partial_res = self.resolve_qpath_anywhere(qself, path, ns, source.defer_to_typeck(), finalize, source);
        if (!partial_res || !source.is_expected(partial_res.expect_full_res())) {
            return self.r.unresolved(path[0].ident, ns, self.diag_metadata);
        }
        if (record_partial_res === RecordPartialRes.Yes) {
            self.r.record_partial_res(node_id, partial_res);
        }
        return partial_res;
    }

    resolve_qpath_anywhere(qself: Option<QSelf>, path: Segment[], primary_ns: Namespace, defer_to_typeck: boolean, finalize: Finalize, source: PathSource): Option<PartialRes> {
        let self = this;
        let fin_res: Option<PartialRes> = None;
        for (let [i, ns] of ([primary_ns, TypeNS, ValueNS] as const).entries()) {
            if (i === 0 || ns !== primary_ns) {
                let partial_res = self.resolve_qpath(qself, path, ns, finalize, source);
                if (partial_res && (partial_res.unresolved_segments() === 0 || defer_to_typeck)) {
                    return partial_res;
                }
                if (fin_res === None) fin_res = partial_res;
            }
        }
        return fin_res;
    }

    resolve_qpath(qself: Option<QSelf>, path: Segment[], ns: Namespace, finalize: Finalize, source: PathSource): Option<PartialRes> {
        let self = this;
        if (qself) throw SyntaxError();
        let result = self.resolve_path(path, ns, finalize, source);
        if (result) return result;
        if ((ns === TypeNS || path.length > 1) && PrimTy.from_name(path[0].ident.name) !== None) {
            let prim = PrimTy.from_name(path[0].ident.name)!;
            let gate_err_sym_msg: Option<[string, string]> = None;
            if (prim === sym.f16 && !self.r.features.f16()) {
                gate_err_sym_msg = [sym.f16, "the type `f16` is unstable"];
            } else if (prim === sym.f128 && !self.r.features.f128()) {
                gate_err_sym_msg = [sym.f128, "the type `f128` is unstable"];
            }
            if (gate_err_sym_msg) {
                let [sym, msg] = gate_err_sym_msg;
                let span = path[0].ident.span;
                self.r.feature_err(sym, span, msg);
            }
            let id = path[0].id;
            if (id !== None) self.r.partial_res_map.set(id, new PartialRes(Res.PrimTy(prim)));
            return PartialRes.with_unresolved_segments(Res.PrimTy(prim), path.length - 1);
        }
        return None;
    }

    resolve_block(block: Block) {
        let self = this;
        self.ribs[ValueNS].push(Rib.new());
        for (let stmt of block.stmts) {
            self.visit_stmt(stmt);
        }
        self.last_block_rib = self.ribs[ValueNS].pop();
    }

    resolve_expr(expr: Expr, parent: Option<Expr>) {
        let self = this;
        if (!(expr instanceof Expr)) throw TypeError();
        switch (expr.kind.tag) {
            case "Path":
                self.smart_resolve_path(expr.id, expr.kind.first, expr.kind.second, PathSource.Expr(parent));
                self.walk_expr(expr);
                break;
            case "Assign":
                if (!self.diag_metadata.is_assign_rhs) self.diag_metadata.in_assignment = expr.span;
                self.visit_expr(expr.kind.two);
                self.diag_metadata.is_assign_rhs = true;
                self.diag_metadata.in_assignment = None;
                self.visit_expr(expr.kind.three);
                self.diag_metadata.is_assign_rhs = false;
                break;
            default: self.walk_expr(expr);
        }
    }

}

import { Binding, hir, $hir, Span, LocalDefId, HirId, TyCtxt, LangItem, Res, Ident, Option, None, Some, bool, assert_ne, Symbol, DesugaringKind, mark_with_reason, with_parent, NodeId, DUMMY_NODE_ID, PartialRes, UnsafeSource, assert_eq, Block, BlockContext, PathContext, Ty, QSelf, Path, ParamMode, ImplTraitContext, AllowReturnTypeNotation } from "../../../src/lowering";

class PerOwnerLoweringState<hir> {
    readonly bodies: {local_id: hir.ItemLocalId, body: hir.Body<hir>}[] = [];
    readonly attrs = new Map<number, readonly unknown[]>();
    item_local_id_counter = new hir.ItemLocalId(1);
    readonly ident_and_label_to_local_id = new Map<NodeId, hir.ItemLocalId>();
    constructor(readonly owner: hir.OwnerId) {}
    owner_id(): hir.OwnerId { return { def_id: this.owner.def_id }; }
}

class SpanLowerer {
    constructor(readonly is_incremental: bool, readonly def_id: LocalDefId) {}
    lower(span: Span): Span {
        return this.is_incremental ? with_parent(span, this.def_id) : span;
    }
}

export class LoweringContext<hir> {
    readonly curr_owner: PerOwnerLoweringState<hir>;
    coroutine_kind: Option<never> = None;
    task_context: Option<HirId> = None;
    readonly arena: hir.Arena;
    constructor(readonly tcx: TyCtxt, owner: hir.OwnerId) {
        this.curr_owner = new PerOwnerLoweringState(owner);
        this.arena = tcx.hir_arena;
    }

    lower_res(res: Res<NodeId>): Res<HirId> {
        let self = this;
        if (!(res instanceof Binding)) return res;
        let owner = self.curr_owner.owner_id();
        let local_id = self.curr_owner.ident_and_label_to_local_id.get(res.id);
        return local_id ? Res.Local({ owner, local_id }) : Res.Err;
    }

    lower_ty_alloc(this: PathContext<hir>, t: Ty, itctx: ImplTraitContext): $hir<hir.Ty<hir>> {
        let self = this;
        return self.arena.alloc(self.lower_ty(t, itctx));
    }

    lower_path_ty(this: PathContext<hir>, t: Ty, qself: Option<QSelf>, path: Path, param_mode: ParamMode, itctx: ImplTraitContext): hir.Ty<hir> {
        let self = this;
        let id = self.lower_node_id(t.id);
        let qpath = self.lower_qpath(t.id, qself, path, param_mode, AllowReturnTypeNotation.Yes, itctx, None);
        return self.ty_path(id, t.span, qpath);
    }

    lower_ty(this: PathContext<hir>, t: Ty, itctx: ImplTraitContext): hir.Ty<hir> {
        let self = this;
        let kind;
        if (!(t instanceof Ty)) throw TypeError();
        switch (t.kind.tag) {
            case "Infer": kind = hir.TyKind.Infer(); break;
            case "Paren": return self.lower_ty(t.kind.parent, itctx);
            case "Path": return self.lower_path_ty(t, t.kind.first, t.kind.second, ParamMode.Explicit, itctx);
            default: throw SyntaxError("unsupported local type");
        }
        return { kind, span: self.lower_span(t.span), hir_id: self.lower_node_id(t.id) };
    }

    ty_path(hir_id: HirId, span: Span, qpath: hir.QPath<hir>): hir.Ty<hir> {
        let self = this;
        let kind = hir.TyKind.Path(qpath);
        return { hir_id, kind, span: self.lower_span(span) };
    }

    next_id(): HirId {
        let self = this;
        let owner = self.curr_owner.owner_id();
        let local_id = self.curr_owner.item_local_id_counter;
        assert_ne(local_id.index(), hir.ItemLocalId.ZERO.index());
        self.curr_owner.item_local_id_counter = new hir.ItemLocalId(local_id.index() + 1);
        return { owner, local_id };
    }

    alias_attrs(id: HirId, target_id: HirId) {
        let self = this;
        assert_eq(id.owner, self.curr_owner.owner_id());
        assert_eq(target_id.owner, self.curr_owner.owner_id());
        let a = self.curr_owner.attrs.get(target_id.local_id.index());
        if (a) {
            if (!a.length) throw Error();
            self.curr_owner.attrs.set(id.local_id.index(), a);
        }
    }

    lower_unsafe_source(u: UnsafeSource): hir.UnsafeSource {
        return u === UnsafeSource.CompilerGenerated ? hir.UnsafeSource.CompilerGenerated : hir.UnsafeSource.UserProvided;
    }

    lower_node_id(ast_node_id: NodeId): HirId {
        let self = this;
        assert_ne(ast_node_id, DUMMY_NODE_ID);
        let owner = self.curr_owner.owner_id();
        let local_id = self.curr_owner.item_local_id_counter;
        assert_ne(local_id.index(), hir.ItemLocalId.ZERO.index());
        self.curr_owner.item_local_id_counter = new hir.ItemLocalId(local_id.index() + 1);
        let hir_id = { owner, local_id };
        return hir_id;
    }

    get_partial_res(id: NodeId): Option<PartialRes> {
        let self = this;
        return self.tcx.partial_res_map.get(id) ?? None;
    }

    expect_full_res(id: NodeId): Res<NodeId> {
        let self = this;
        return self.get_partial_res(id)?.expect_full_res() ?? Res.Err;
    }

    make_lang_item_qpath(lang_item: LangItem, span: Span, args: Option<$hir<hir.GenericArgs<hir>>>): hir.QPath<hir> {
        let self = this;
        return hir.QPath.Resolved(None, self.make_lang_item_path(lang_item, span, args));
    }

    make_lang_item_path(lang_item: LangItem, span: Span, args: Option<$hir<hir.GenericArgs<hir>>>): $hir<hir.Path<hir>> {
        let self = this;
        let def_id = self.tcx.require_lang_item(lang_item, span);
        let def_kind = self.tcx.def_kind(def_id);
        let res = Res.Def(def_kind, def_id);
        return self.arena.alloc({ span, res, segments: self.arena.alloc_from_iter_segments([{ ident: Ident.new(lang_item.name(), span), hir_id: self.next_id(), res, args, infer_args: args === None, delegation_child_segment: false }]) });
    }

    mark_span_with_reason(reason: DesugaringKind, span: Span, allow_internal_unstable: Option<readonly Symbol[]>): Span {
        let self = this;
        return mark_with_reason(span, reason, self.curr_owner.owner_id().def_id);
    }

    span_lowerer(): SpanLowerer {
        let self = this;
        return new SpanLowerer(self.tcx.sess.opts.incremental !== null, self.curr_owner.owner_id().def_id);
    }

    lower_span(span: Span): Span {
        let self = this;
        return self.span_lowerer().lower(span);
    }

    lower_ident(ident: Ident): Ident {
        let self = this;
        return Ident.new(ident.name, self.lower_span(ident.span));
    }

    ty(span: Span, kind: hir.TyKind<hir>): hir.Ty<hir> {
        let self = this;
        return { hir_id: self.next_id(), kind, span: self.lower_span(span) };
    }

    ty_tup(span: Span, tys: $hir<[hir.Ty<hir>]>): hir.Ty<hir> {
        let self = this;
        return self.ty(span, hir.TyKind.Tup(tys));
    }

    stmt(span: Span, kind: hir.StmtKind<hir>): hir.Stmt<hir> {
        let self = this;
        return { span: self.lower_span(span), kind, hir_id: self.next_id() };
    }

    stmt_expr(span: Span, expr: hir.Expr<hir>): hir.Stmt<hir> {
        let self = this;
        return self.stmt(span, hir.StmtKind.Expr(self.arena.alloc(expr)));
    }

    block_expr(expr: $hir<hir.Expr<hir>>): $hir<hir.Block<hir>> {
        let self = this;
        return self.block_all(expr.span, [], Some(expr));
    }

    block_all(span: Span, stmts: $hir<[hir.Stmt<hir>]>, expr: Option<$hir<hir.Expr<hir>>>): $hir<hir.Block<hir>> {
        let self = this;
        let blk = { stmts, expr, hir_id: self.next_id(), rules: hir.BlockCheckMode.DefaultBlock, span: self.lower_span(span), targeted_by_break: false };
        return self.arena.alloc(blk);
    }

    lower_block_expr(this: BlockContext<hir>, b: Block): hir.Expr<hir> {
        let self = this;
        let block = self.lower_block(b, false);
        return self.expr_block(block);
    }

}

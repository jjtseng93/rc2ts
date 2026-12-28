import { PatKind, ErrorGuaranteed, DUMMY_SP, expand, TokenStream, NodeId, DiagCtxtHandle, MACRO_ARGUMENTS, Parser, Session, ParseSess, LocalExpnId, SourceMap, Span, SmallVec, ast, Option, Box, Some, None, bool } from "../../../src/expand-base";

function make_stmts_default(expr: Option<Box<ast.Expr>>): Option<SmallVec<[ast.Stmt, 1]>> {
    return expr ? [new ast.Stmt(ast.DUMMY_NODE_ID, ast.StmtKind.Expr(expr), expr.span)] : None;
}

type Self = MacResult;
export class MacResult {
    make_expr(this: Box<Self>): Option<Box<ast.Expr>> { return None }
    make_items(this: Box<Self>): Option<SmallVec<[Box<ast.Item>, 1]>> { return None }
    make_impl_items(this: Box<Self>): Option<SmallVec<[Box<ast.AssocItem>, 1]>> { return None }
    make_trait_impl_items(this: Box<Self>): Option<SmallVec<[Box<ast.AssocItem>, 1]>> { return None }
    make_trait_items(this: Box<Self>): Option<SmallVec<[Box<ast.AssocItem>, 1]>> { return None }
    make_foreign_items(this: Box<Self>): Option<SmallVec<[Box<ast.ForeignItem>, 1]>> { return None }
    make_pat(this: Box<Self>): Option<Box<ast.Pat>> { return None }
    make_stmts(this: Box<Self>): Option<SmallVec<[ast.Stmt, 1]>> { return make_stmts_default(this.make_expr()) }
    make_ty(this: Box<Self>): Option<Box<ast.Ty>> { return None }
    make_arms(this: Box<Self>): Option<SmallVec<[ast.Arm, 1]>> { return None }
    make_expr_fields(this: Box<Self>): Option<SmallVec<[ast.ExprField, 1]>> { return None }
    make_pat_fields(this: Box<Self>): Option<SmallVec<[ast.PatField, 1]>> { return None }
    make_generic_params(this: Box<Self>): Option<SmallVec<[ast.GenericParam, 1]>> { return None }
    make_params(this: Box<Self>): Option<SmallVec<[ast.Param, 1]>> { return None }
    make_field_defs(this: Box<Self>): Option<SmallVec<[ast.FieldDef, 1]>> { return None }
    make_variants(this: Box<Self>): Option<SmallVec<[ast.Variant, 1]>> { return None }
    make_where_predicates(this: Box<Self>): Option<SmallVec<[ast.WherePredicate, 1]>> { return None }
    make_crate(this: Box<Self>): Option<ast.Crate> { throw Error() }
}

export class MacEager extends MacResult {
    public expr: Option<Box<ast.Expr>> = None;
    public items: Option<SmallVec<[Box<ast.Item>, 1]>> = None;
    public ty: Option<Box<ast.Ty>> = None;
    static expr(v: Box<ast.Expr>): Box<MacResult> {
        let value = new MacEager();
        value.expr = Some(v);
        return Box.new(value);
    }
    static items(v: SmallVec<[Box<ast.Item>, 1]>): Box<MacResult> {
        let value = new MacEager();
        value.items = Some(v);
        return Box.new(value);
    }
    static ty(v: Box<ast.Ty>): Box<MacResult> {
        let value = new MacEager();
        value.ty = Some(v);
        return Box.new(value);
    }
    make_expr(): Option<Box<ast.Expr>> { return this.expr; }
    make_items(): Option<SmallVec<[Box<ast.Item>, 1]>> { return this.items; }
    make_ty(): Option<Box<ast.Ty>> { return this.ty; }
}

export type ExpandResult<T, U> = { Ready: T } | { Retry: U };
export const ExpandResult = {
    Ready<T>(Ready: T) { return { Ready } },
    Retry<U>(Retry: U) { return { Retry } },
};
export type MacroExpanderResult<$cx = unknown> = ExpandResult<Box<MacResult>, void>;

export class DummyResult extends MacResult {
    private constructor(readonly guar: Option<ErrorGuaranteed>, readonly span: Span) { super(); }
    static any(span: Span, guar: ErrorGuaranteed): Box<MacResult> {
        return Box.new(new DummyResult(Some(guar), span));
    }
    static any_valid(span: Span): Box<MacResult> {
        return Box.new(new DummyResult(None, span));
    }
    static raw_expr(sp: Span, guar: Option<ErrorGuaranteed>): Box<ast.Expr> {
        return Box.new(new ast.Expr(ast.DUMMY_NODE_ID, guar !== None ? ast.ExprKind.Err(guar) : ast.ExprKind.Tup([]), sp, [], None));
    }
    make_expr(this: Box<DummyResult>): Option<Box<ast.Expr>> {
        return Some(DummyResult.raw_expr(this.span, this.guar));
    }
    make_pat(this: Box<DummyResult>): Option<Box<ast.Pat>> {
        return Some(Box.new(new ast.Pat(ast.DUMMY_NODE_ID, PatKind.Wild, this.span)));
    }
    make_items(this: Box<DummyResult>): Option<SmallVec<[Box<ast.Item>, 1]>> {
        return Some([]);
    }
    make_impl_items(this: Box<DummyResult>): Option<SmallVec<[Box<ast.AssocItem>, 1]>> {
        return Some([]);
    }
    make_trait_impl_items(this: Box<DummyResult>): Option<SmallVec<[Box<ast.AssocItem>, 1]>> {
        return Some([]);
    }
    make_trait_items(this: Box<DummyResult>): Option<SmallVec<[Box<ast.AssocItem>, 1]>> {
        return Some([]);
    }
    make_foreign_items(this: Box<Self>): Option<SmallVec<[Box<ast.ForeignItem>, 1]>> {
        return Some([]);
    }
    make_stmts(this: Box<DummyResult>): Option<SmallVec<[ast.Stmt, 1]>> {
        return Some([new ast.Stmt(ast.DUMMY_NODE_ID, ast.StmtKind.Expr(DummyResult.raw_expr(this.span, this.guar)), this.span)]);
    }
    make_ty(this: Box<DummyResult>): Option<Box<ast.Ty>> {
        return Some(Box.new(new ast.Ty(ast.DUMMY_NODE_ID, ast.TyKind.Tup([]), this.span)));
    }
    make_arms(this: Box<DummyResult>): Option<SmallVec<[ast.Arm, 1]>> {
        return Some([]);
    }
    make_expr_fields(this: Box<DummyResult>): Option<SmallVec<[ast.ExprField, 1]>> {
        return Some([]);
    }
    make_pat_fields(this: Box<DummyResult>): Option<SmallVec<[ast.PatField, 1]>> {
        return Some([]);
    }
    make_generic_params(this: Box<DummyResult>): Option<SmallVec<[ast.GenericParam, 1]>> {
        return Some([]);
    }
    make_params(this: Box<DummyResult>): Option<SmallVec<[ast.Param, 1]>> {
        return Some([]);
    }
    make_field_defs(this: Box<DummyResult>): Option<SmallVec<[ast.FieldDef, 1]>> {
        return Some([]);
    }
    make_variants(this: Box<DummyResult>): Option<SmallVec<[ast.Variant, 1]>> {
        return Some([]);
    }
    make_crate(this: Box<DummyResult>): Option<ast.Crate> {
        return Some(new ast.Crate({ attrs: [], items: [], spans: { inner_span: DUMMY_SP, inject_use_span: DUMMY_SP }, id: ast.DUMMY_NODE_ID, is_placeholder: false }));
    }
}

export interface ExpansionData {
    id: LocalExpnId,
    lint_node_id: NodeId,
    is_trailing_mac: bool,
}

export class ExtCtxt {
    constructor(readonly sess: Session, readonly current_expansion: ExpansionData, readonly ecfg: expand.ExpansionConfig = expand.ExpansionConfig.default()) {}
    public dcx(): DiagCtxtHandle {
        return this.sess.dcx();
    }
    public new_parser_from_tts(stream: TokenStream): Parser {
        return Parser.new(this.sess.psess, stream, MACRO_ARGUMENTS);
    }
    public source_map(): SourceMap {
        return this.sess.psess.source_map();
    }
    public psess(): ParseSess {
        return this.sess.psess;
    }
    public with_def_site_ctxt(span: Span): Span {
        return Span.with_def_site_ctxt(span, this.current_expansion.id);
    }
    public trace_macros(): bool { return this.ecfg.trace_mac; }
    public set_trace_macros(x: bool) { this.ecfg.trace_mac = x; }
}
